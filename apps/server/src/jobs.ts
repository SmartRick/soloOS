import type { Job, JobRepository } from "@maitian/db";
import type { CoreServices } from "@maitian/core";
import type { ContentImportInput } from "@maitian/core";
import { DataXBudgetError, DataXConfigError } from "@maitian/datax";
import type { Platform } from "@maitian/shared";

const MAX_TRANSCRIPT_POLLS = 30;
const MAX_TRANSCRIPT_DURATION_MS = 30 * 60_000;

export type JobHandler = (
  payload: Record<string, unknown>,
  signal: AbortSignal,
  job: Job,
) => Promise<unknown>;

export class JobRunner {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly controllers = new Map<string, AbortController>();
  private timer: NodeJS.Timeout | undefined;
  private active = 0;
  private ticking = false;
  private stopped = true;
  private readonly concurrency: number;

  constructor(
    private readonly repo: JobRepository,
    private readonly core: CoreServices,
    options: { concurrency?: number } = {},
  ) {
    this.concurrency = Math.max(1, options.concurrency ?? 2);
    this.registerDefaults();
  }

  private registerDefaults(): void {
    this.register("persona.discover", async (payload, signal) => {
      const personaId = String(payload.personaId ?? "");
      if (!personaId) throw new Error("persona.discover 需要 personaId");
      if (signal.aborted) throw new Error("任务已取消");
      return this.core.discovery.collect(
        personaId,
        (payload.platforms as Platform[] | undefined) ?? [
          "douyin",
          "xiaohongshu",
        ],
      );
    });
    this.register("persona.intel_scheduled", async (payload, signal) => {
      const personaId = String(payload.personaId ?? "");
      if (!personaId) throw new Error("persona.intel_scheduled 需要 personaId");
      if (signal.aborted) throw new Error("任务已取消");
      return this.core.discovery.collect(
        personaId,
        (payload.platforms as Platform[] | undefined) ?? [
          "douyin",
          "xiaohongshu",
        ],
      );
    });
    this.register("persona.review_scheduled", async (payload, signal) => {
      const personaId = String(payload.personaId ?? "");
      if (!personaId) throw new Error("persona.review_scheduled 需要 personaId");
      if (signal.aborted) throw new Error("任务已取消");
      return this.core.review.daily(personaId, {
        day: payload.day ? String(payload.day) : undefined,
        timeZone: payload.timeZone ? String(payload.timeZone) : undefined,
      });
    });
    this.register("persona.benchmarks.refresh", async (payload, signal) => {
      const personaId = String(payload.personaId ?? "");
      if (!personaId) throw new Error("persona.benchmarks.refresh 需要 personaId");
      if (signal.aborted) throw new Error("任务已取消");
      return this.core.benchmarks.refreshPersona(personaId);
    });
    this.register("benchmark.sync", async (payload, signal) => {
      const benchmarkId = Number(payload.benchmarkId);
      if (!Number.isFinite(benchmarkId))
        throw new Error("benchmark.sync 需要 benchmarkId");
      if (signal.aborted) throw new Error("任务已取消");
      return this.core.benchmarks.sync(benchmarkId);
    });
    this.register("content.transcript", async (payload, signal) => {
      const personaId = String(payload.personaId ?? "");
      const platform = payload.platform as Platform;
      const postId = String(payload.postId ?? "");
      if (!personaId || !platform || !postId)
        throw new Error("content.transcript 需要 personaId/platform/postId");
      if (signal.aborted) throw new Error("任务已取消");
      const post = this.core.posts.get(platform, postId);
      if (!post) throw new Error("内容不存在");
      const result = await this.core.analysis.analyze(post);
      if (result.pending) {
        this.core.jobs.create({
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
    this.register("content.transcript_poll", async (payload, signal) => {
      const personaId = String(payload.personaId ?? "");
      const platform = payload.platform as Platform;
      const postId = String(payload.postId ?? "");
      const job = String(payload.job ?? "");
      const pollCount = Number(payload.pollCount ?? 1);
      const startedAt = Number(payload.startedAt ?? Date.now());
      if (!personaId || !platform || !postId || !job)
        throw new Error("content.transcript_poll 需要 job/personaId/platform/postId");
      if (signal.aborted) throw new Error("任务已取消");
      const post = this.core.posts.get(platform, postId);
      if (!post) throw new Error("内容不存在");
      const result = await this.core.analysis.poll(job, post);
      if (result.pending) {
        if (
          pollCount >= MAX_TRANSCRIPT_POLLS ||
          Date.now() - startedAt >= MAX_TRANSCRIPT_DURATION_MS
        ) {
          throw new Error(
            `转写任务轮询超时（已轮询 ${pollCount} 次，job=${job}）`,
          );
        }
        this.core.jobs.create({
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
    this.register("content.import", async (payload, signal) => {
      const personaId = String(payload.personaId ?? "");
      if (!personaId) throw new Error("content.import 需要 personaId");
      if (signal.aborted) throw new Error("任务已取消");
      const { personaId: _personaId, ...input } = payload;
      return this.core.content.importLink(
        personaId,
        input as unknown as ContentImportInput,
      );
    });
  }

  register(type: string, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.repo.recoverRunning();
    this.timer = setInterval(() => void this.tick(), 1500);
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
  }

  async tick(): Promise<void> {
    if (this.stopped || this.ticking) return;
    this.ticking = true;
    try {
      while (!this.stopped && this.active < this.concurrency) {
        const job = this.repo.claimNext();
        if (!job) break;
        this.active += 1;
        void this.execute(job).finally(() => {
          this.active -= 1;
          void this.tick();
        });
      }
    } finally {
      this.ticking = false;
    }
  }

  cancel(jobId: string): void {
    this.repo.cancel(jobId);
    this.controllers.get(jobId)?.abort();
  }

  private async execute(job: Job): Promise<void> {
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    try {
      const latest = this.repo.get(job.id);
      if (!latest || latest.cancelRequested) {
        this.repo.markCancelled(job.id);
        return;
      }
      const handler = this.handlers.get(job.type);
      if (!handler)
        throw new Error(`没有注册任务处理器：${job.type}`);
      const result = await handler(job.payload, controller.signal, job);
      const after = this.repo.get(job.id);
      if (after?.cancelRequested) {
        this.repo.markCancelled(job.id);
      } else if (controller.signal.aborted && this.stopped) {
        // 服务优雅停机：保留 running 状态供下次启动 recoverRunning() 恢复
        return;
      } else if (controller.signal.aborted) {
        this.repo.markCancelled(job.id);
      } else {
        this.repo.complete(job.id, result);
      }
    } catch (error) {
      const after = this.repo.get(job.id);
      if (after?.cancelRequested) {
        this.repo.markCancelled(job.id);
      } else if (controller.signal.aborted && this.stopped) {
        return;
      } else if (controller.signal.aborted) {
        this.repo.markCancelled(job.id);
      } else {
        const message =
          error instanceof Error ? error.message : String(error);
        const nonRetryable =
          error instanceof DataXConfigError ||
          error instanceof DataXBudgetError ||
          message.includes("轮询超时") ||
          message.includes("不支持");
        this.repo.fail(job.id, message, {
          maxAttempts: nonRetryable ? job.attempts : 3,
          retryAfter: new Date(Date.now() + 30_000 * job.attempts).toISOString(),
        });
      }
    } finally {
      this.controllers.delete(job.id);
    }
  }
}
