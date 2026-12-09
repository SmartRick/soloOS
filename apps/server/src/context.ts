import {
  DataXArchiveRepository,
  PublishRepository,
  openDatabase,
  type DB,
} from "@maitian/db";
import { DataXClient, MediaArchive } from "@maitian/datax";
import { createCoreServices, type CoreServices } from "@maitian/core";
import {
  PublishActions,
  PublishArchiveNotesService,
  PublishConfigService,
  PublishDaemon,
  PublishLegacyService,
  PublishReviewService,
  PublishService,
} from "@maitian/publish";
import { AgentService } from "@maitian/agent";
import type { Platform } from "@maitian/shared";
import { ActiveAgentRunManager } from "./agent-runs.js";
import {
  analyzePostSmart,
  enqueueMissingRecommendationAnalyses,
  pollAndEnrichTranscript,
} from "./content-ai.js";
import { REPO_ROOT, type AppConfig } from "./config.js";
import { seedDemo } from "./demo.js";
import { JobRunner } from "./jobs.js";
import { RuntimeConfigService } from "./runtime-config.js";
import { Scheduler } from "./scheduler.js";

export interface AppContext {
  config: AppConfig;
  runtimeConfig: RuntimeConfigService;
  db: DB;
  datax: DataXClient;
  media: MediaArchive;
  core: CoreServices;
  publish: PublishService;
  publishLegacy: PublishLegacyService;
  publishActions: PublishActions;
  publishDaemon: PublishDaemon;
  publishConfig: PublishConfigService;
  publishRepo: PublishRepository;
  publishArchiveNotes: PublishArchiveNotesService;
  publishReviews: PublishReviewService;
  agent: AgentService;
  activeRuns: ActiveAgentRunManager;
  jobRunner: JobRunner;
  scheduler: Scheduler;
}

export function createContext(config: AppConfig): AppContext {
  const db = openDatabase(config.dbPath);
  if (config.demo) seedDemo(db, config.dataDir);
  const archiveRepo = new DataXArchiveRepository(db);
  const datax = new DataXClient({
    apiKey: config.datax.apiKey,
    baseUrl: config.datax.baseUrl,
    dataDir: config.dataDir,
    archive: archiveRepo,
    dailyBudgetUsd: config.datax.dailyBudgetUsd,
    minIntervalMs: config.datax.minIntervalMs,
    timeoutMs: config.datax.timeoutMs,
    source: "maitian-server",
  });
  const core = createCoreServices(db, datax, {
    dataDir: config.dataDir,
    attachmentLimits: config.attachments,
  });
  core.personas.ensureDefault();
  const media = new MediaArchive(config.dataDir, core.repositories.archive);
  const publishRepo = new PublishRepository(db);
  const publishConfig = new PublishConfigService(publishRepo, {
    repoRoot: REPO_ROOT,
  });
  if (!config.demo) {
    publishConfig.ensureRootDir();
  }
  const publish = new PublishService(publishRepo, publishConfig);
  const publishLegacy = new PublishLegacyService(publishRepo, publishConfig);
  const publishArchiveNotes = new PublishArchiveNotesService(publishRepo);
  const publishReviews = new PublishReviewService(publishRepo, publishConfig);
  const publishActions = new PublishActions(
    publishRepo,
    publishConfig,
    undefined,
    { dataDir: config.dataDir },
  );
  const publishDaemon = new PublishDaemon(
    publishRepo,
    publishConfig,
    publishActions,
  );
  const agent = new AgentService(
    { ...config.agent, allowEnvFallback: !config.demo },
    core,
    core.agentRuns,
  );
  const runtimeConfig = new RuntimeConfigService(db, config, datax, agent);
  const jobRunner = new JobRunner(core.jobs, core);
  core.cancelJob = (id) => jobRunner.cancel(id);
  const scheduler = new Scheduler(core, core.schedules);
  const ctx: AppContext = {
    config,
    runtimeConfig,
    db,
    datax,
    media,
    core,
    publish,
    publishLegacy,
    publishActions,
    publishDaemon,
    publishConfig,
    publishRepo,
    publishArchiveNotes,
    publishReviews,
    agent,
    activeRuns: null as unknown as ActiveAgentRunManager,
    jobRunner,
    scheduler,
  };
  ctx.activeRuns = new ActiveAgentRunManager(ctx);
  // 升级后台任务处理器：支持视频转写+AI结构化、图文多模态视觉解析，以及每日推送自动全量解析
  jobRunner.register("content.transcript", async (payload, signal) => {
    const personaId = String(payload.personaId ?? "");
    const platform = payload.platform as Platform;
    const postId = String(payload.postId ?? "");
    if (!personaId || !platform || !postId) {
      throw new Error("content.transcript 需要 personaId/platform/postId");
    }
    if (signal.aborted) throw new Error("任务已取消");
    const post = core.posts.get(platform, postId);
    if (!post) throw new Error("内容不存在");
    const result = await analyzePostSmart(ctx, personaId, post, { signal });
    if (result.pending) {
      core.jobs.create({
        type: "content.transcript_poll",
        personaId,
        payload: {
          personaId,
          platform,
          postId,
          job: result.job,
          pollCount: 1,
          startedAt: Date.now(),
        },
        runAfter: new Date(
          Date.now() + result.retryAfterSeconds * 1000,
        ).toISOString(),
      });
    }
    return result;
  });
  jobRunner.register("content.transcript_poll", async (payload, signal) => {
    const personaId = String(payload.personaId ?? "");
    const platform = payload.platform as Platform;
    const postId = String(payload.postId ?? "");
    const job = String(payload.job ?? "");
    const pollCount = Number(payload.pollCount ?? 1);
    const startedAt = Number(payload.startedAt ?? Date.now());
    if (!personaId || !platform || !postId || !job) {
      throw new Error("content.transcript_poll 需要 job/personaId/platform/postId");
    }
    if (signal.aborted) throw new Error("任务已取消");
    const post = core.posts.get(platform, postId);
    if (!post) throw new Error("内容不存在");
    const result = await pollAndEnrichTranscript(ctx, personaId, job, post, signal);
    if (result.pending) {
      if (pollCount >= 30 || Date.now() - startedAt >= 30 * 60_000) {
        throw new Error(`转写任务轮询超时（已轮询 ${pollCount} 次，job=${job}）`);
      }
      core.jobs.create({
        type: "content.transcript_poll",
        personaId,
        payload: {
          personaId,
          platform,
          postId,
          job: result.job,
          pollCount: pollCount + 1,
          startedAt,
        },
        runAfter: new Date(
          Date.now() + result.retryAfterSeconds * 1000,
        ).toISOString(),
      });
    }
    return result;
  });
  jobRunner.register("persona.discover", async (payload, signal) => {
    const personaId = String(payload.personaId ?? "");
    if (!personaId) throw new Error("persona.discover 需要 personaId");
    if (signal.aborted) throw new Error("任务已取消");
    const res = await core.discovery.collect(
      personaId,
      (payload.platforms as Platform[] | undefined) ?? ["douyin", "xiaohongshu"],
    );
    const analyzed = enqueueMissingRecommendationAnalyses(ctx, personaId, {
      day: res.day,
    });
    return { ...res, analyzed };
  });
  jobRunner.register("persona.intel_scheduled", async (payload, signal) => {
    const personaId = String(payload.personaId ?? "");
    if (!personaId) throw new Error("persona.intel_scheduled 需要 personaId");
    if (signal.aborted) throw new Error("任务已取消");
    const res = await core.discovery.collect(
      personaId,
      (payload.platforms as Platform[] | undefined) ?? ["douyin", "xiaohongshu"],
    );
    const analyzed = enqueueMissingRecommendationAnalyses(ctx, personaId, {
      day: res.day,
    });
    return { ...res, analyzed };
  });
  return ctx;
}
