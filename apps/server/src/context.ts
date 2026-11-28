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
  PublishConfigService,
  PublishDaemon,
  PublishLegacyService,
  PublishService,
} from "@maitian/publish";
import { AgentService } from "@maitian/agent";
import { REPO_ROOT, type AppConfig } from "./config.js";
import { seedDemo } from "./demo.js";
import { JobRunner } from "./jobs.js";
import { Scheduler } from "./scheduler.js";

export interface AppContext {
  config: AppConfig;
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
  agent: AgentService;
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
  const publish = new PublishService(publishRepo, publishConfig);
  const publishLegacy = new PublishLegacyService(publishRepo, publishConfig);
  const publishActions = new PublishActions(publishRepo, publishConfig);
  const publishDaemon = new PublishDaemon(
    publishRepo,
    publishConfig,
    publishActions,
  );
  const agent = new AgentService(config.agent, core, core.agentRuns);
  const jobRunner = new JobRunner(core.jobs, core);
  core.cancelJob = (id) => jobRunner.cancel(id);
  const scheduler = new Scheduler(core, core.schedules);
  return {
    config,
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
    agent,
    jobRunner,
    scheduler,
  };
}
