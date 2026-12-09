import fs from "node:fs";
import path from "node:path";
import type { PublishRepository } from "@maitian/db";
import type { PublishActions } from "./actions.js";
import type { PublishConfigService } from "./config.js";
import { notify } from "./feishu.js";
import { articleAvailable, X_ARTICLE_LEAD_MINUTES } from "./article.js";
import { PublishReviewService } from "./review.js";
import { PublishScheduleRuntime } from "./schedule-runtime.js";
import {
  SCHEDULE_DAY,
  SCHEDULE_MIN,
  eveningCheckDue,
  latestDailyDay,
  linkCheckDue,
} from "./schedules.js";

const OPTIONAL_PLATFORMS = new Set(["kuaishou", "zhihu", "wechat"]);

const NAMES: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
  channels: "视频号",
  kuaishou: "快手",
  zhihu: "知乎",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
};

function readProject(directory: string): Record<string, any> | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(directory, "publish.json"), "utf8"),
    );
  } catch {
    return null;
  }
}

function logError(label: string, error: unknown): void {
  console.error(
    `${label}：`,
    error instanceof Error ? error.message : error,
  );
}

/**
 * 麦田发布守护进程（三路独立并发调度）：
 * 1. `daemon`：取链接、提醒、72h 加密采样、保活、每日流量/复盘、每日体检（独立 interval/daily 规则）
 * 2. `watchPublications`：精确睡眠触发 X 长文定时前 25 分钟脚本
 * 3. `watchEveningPreflight`：每 5 分钟扫描新计划与发布前晚间登录预检（仅检查该期 planned 平台）
 */
export class PublishDaemon {
  private running = false;
  private daemonCheckInFlight = false;
  private unsubscribeConfig: (() => void) | null = null;
  private readonly loops: Array<Promise<void>> = [];
  private readonly reviews: PublishReviewService;
  private readonly runtime: PublishScheduleRuntime;

  constructor(
    private readonly repo: PublishRepository,
    private readonly config: PublishConfigService,
    private readonly actions: PublishActions,
  ) {
    this.reviews = new PublishReviewService(repo, config);
    this.runtime = new PublishScheduleRuntime(repo, config);
  }

  notifyScheduleChange(): void {
    this.runtime.notifyScheduleChange();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.runtime.reset();
    this.unsubscribeConfig = this.config.onChange(() =>
      this.notifyScheduleChange(),
    );
    this.loops.length = 0;
    this.loops.push(
      this.runtime.watchSchedule(
        "daemon",
        () => true,
        () => this.checkDaemon(),
        (error) => logError("发布守护巡检出错", error),
      ),
      this.watchPublications(),
      this.watchEveningPreflight(),
    );
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.unsubscribeConfig?.();
    this.unsubscribeConfig = null;
    this.runtime.stop();
  }

  async waitForIdle(timeoutMs = 5000): Promise<void> {
    if (!this.loops.length) return;
    await Promise.race([
      Promise.allSettled(this.loops),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  }

  private everyDue(key: string, ms: number, now = Date.now()): boolean {
    const last = Number(this.repo.getMeta(key) || 0);
    return now - last >= ms;
  }

  private markEvery(key: string, now = Date.now()): void {
    this.repo.setMeta(key, String(now));
  }

  private every(key: string, ms: number, now = Date.now()): boolean {
    if (!this.everyDue(key, ms, now)) return false;
    this.markEvery(key, now);
    return true;
  }

  async checkDaemon(now = Date.now()): Promise<void> {
    if (this.daemonCheckInFlight) return;
    this.daemonCheckInFlight = true;
    try {
      const settings = this.config.get();
      const episodes = this.repo
        .episodes()
        .filter((episode) => now - Date.parse(episode.createdAt) < 14 * SCHEDULE_DAY);

      for (const episode of episodes) {
        if (this.runtime.isStopped()) return;
        const tasks = this.repo.getTasks(episode.id);
        if (!tasks.length) continue;
        const createdAt = Date.parse(episode.createdAt) || now;
        const schedule = episode.schedule ? Date.parse(episode.schedule) : 0;

        const waiting = tasks.filter((task) => task.state === "awaiting_user");
        if (
          waiting.length &&
          this.every(`remind:${episode.id}`, 20 * SCHEDULE_MIN, now)
        ) {
          const changed = await this.actions
            .syncEpisode(
              episode.id,
              waiting.map((task) => task.platform),
              { quiet: true },
            )
            .catch(() => ({ changed: false }));
          const still = this.repo
            .getTasks(episode.id)
            .filter((task) => task.state === "awaiting_user");
          if (still.length && !changed.changed) {
            const labels = still.map((task) => {
              const name = NAMES[task.platform] ?? task.platform;
              return task.detail?.startsWith("查重失败")
                ? `${name}（${task.detail.slice(0, 80)}）`
                : name;
            });
            await notify(
              settings,
              `⏰ ${episode.name}\n还在等你点发布：${labels.join("、")}${
                schedule
                  ? `\n定时时间 ${episode.schedule!.replace("T", " ").slice(0, 16)}`
                  : ""
              }`,
            );
          }
        }

        const unsettled = tasks.filter(
          (task) =>
            task.state === "scheduled" ||
            (task.state === "published" &&
              !task.url &&
              task.platform !== "channels"),
        );
        const prevSync = Number(this.repo.getMeta(`sync:${episode.id}`) || 0);
        if (
          unsettled.length &&
          linkCheckDue(schedule || null, createdAt, prevSync, now) &&
          this.every(`sync:${episode.id}`, 30 * SCHEDULE_MIN, now)
        ) {
          await this.actions
            .syncEpisode(
              episode.id,
              unsettled.map((task) => task.platform),
              { quiet: true },
            )
            .catch((error) => logError("守护进程 sync 出错", error));
          const remaining = this.repo
            .getTasks(episode.id)
            .filter(
              (task) =>
                task.state !== "published" &&
                task.state !== "skipped",
            );
          const hasPublished = this.repo
            .getTasks(episode.id)
            .some((task) => task.state === "published");
          if (
            hasPublished &&
            !remaining.length &&
            !this.repo.getMeta(`done:${episode.id}`)
          ) {
            this.repo.setMeta(`done:${episode.id}`, "1");
            await notify(settings, `🎉 ${episode.name}\n全部平台已发布`);
          }
        }

        const publishedAt = Date.parse(episode.schedule ?? episode.createdAt);
        if (
          now > publishedAt + 30 * SCHEDULE_MIN &&
          now < publishedAt + 72 * 3600e3 &&
          this.repo
            .getTasks(episode.id)
            .some((task) => task.state === "published") &&
          this.every(
            `sample:${episode.id}`,
            (settings.sampleHours || 6) * 60 * SCHEDULE_MIN,
            now,
          )
        ) {
          await this.actions
            .collectMetrics(episode.id, { notifyReport: false })
            .catch((error) => logError("加密采样出错", error));
        }
      }

      for (const platform of settings.keepAlive ?? []) {
        if (this.runtime.isStopped()) return;
        if ((settings.disabled ?? []).includes(platform)) continue;
        if (
          !this.every(
            `keep:${platform}`,
            (settings.keepAliveMinutes || 60) * SCHEDULE_MIN,
            now,
          )
        )
          continue;
        await this.actions
          .checkKeepAlive([platform])
          .catch((error) => logError("登录保活出错", error));
      }

      const metricsDay = latestDailyDay(10, now);
      if (
        (this.repo.getMeta("metricsCutoffDay") ||
          this.repo.getMeta("metricsDay")) !== metricsDay
      ) {
        let metricsOk = true;
        await this.actions.collectAllMetrics().catch((error) => {
          metricsOk = false;
          logError("流量采集出错", error);
        });
        if (metricsOk) {
          this.repo.setMeta("metricsCutoffDay", metricsDay);
          this.repo.setMeta("metricsDay", latestDailyDay(0, now));
        }
        try {
          const messages = this.reviews.due((key) => {
            if (this.repo.getMeta(key)) return false;
            this.repo.setMeta(key, String(Date.now()));
            return true;
          });
          for (const message of messages) await notify(settings, message);
        } catch (error) {
          logError("复盘通知出错", error);
        }
      }

      const doctorDay = latestDailyDay(9, now);
      if (
        (this.repo.getMeta("doctorCutoffDay") ||
          this.repo.getMeta("doctorDay")) !== doctorDay
      ) {
        const result = await this.actions.checkPlatforms([]).catch((error) => {
          logError("每日体检出错", error);
          return null;
        });
        if (result) {
          this.repo.setMeta("doctorCutoffDay", doctorDay);
          this.repo.setMeta("doctorDay", latestDailyDay(0, now));
          const bad = Object.entries(result).filter(([, value]) => !value.ok);
          if (bad.length) {
            await notify(
              settings,
              `🩺 发布中控体检\n${Object.entries(result)
                .map(
                  ([platform, value]) =>
                    `${NAMES[platform] ?? platform}：${
                      value.ok ? "✅ 已登录" : `❌ ${value.reason ?? "未登录"}`
                    }`,
                )
                .join("\n")}`,
            );
          }
        }
      }
    } finally {
      this.daemonCheckInFlight = false;
    }
  }

  async checkPublicationsOnce(now = Date.now()): Promise<number> {
    const settings = this.config.get();
    const disabled = new Set(settings.disabled ?? []);
    let nextWake = now + 5 * SCHEDULE_MIN;
    const rows = this.repo.scheduledPublicationRows();

    for (const row of rows) {
      const sched = Date.parse(row.schedule);
      if (!Number.isFinite(sched)) continue;

      if (
        row.platform === "x" &&
        row.state === "scheduled" &&
        !disabled.has("x") &&
        now <= sched + 20 * SCHEDULE_MIN &&
        !this.repo.getMeta(`xart:${row.episodeId}`) &&
        articleAvailable(settings)
      ) {
        const project = readProject(row.dir);
        if (project?.platforms?.x?.mode !== "article+quote") continue;
        const due = sched - X_ARTICLE_LEAD_MINUTES * SCHEDULE_MIN;
        if (now < due) {
          nextWake = Math.min(nextWake, due);
        } else {
          try {
            const started = await this.actions.startXArticle(row.episodeId);
            if (started.started) {
              this.repo.setMeta(`xart:${row.episodeId}`, String(now));
            }
          } catch (error) {
            logError("X 长文脚本启动出错", error);
          }
        }
      }
    }
    return nextWake;
  }

  async checkEveningPreflightOnce(now = Date.now()): Promise<void> {
    const settings = this.config.get();
    if (this.every("scanPlans", 30 * SCHEDULE_MIN, now)) {
      const planned = this.actions.scanPlans();
      if (planned.length) {
        await notify(
          settings,
          `🗓 发现新发布计划 ${planned.length} 期\n${planned.join("\n")}`,
        );
      }
    }
    const disabled = new Set(settings.disabled ?? []);
    const optedIn = new Set((settings.batches ?? []).flat());
    const nextSweep = now + 5 * SCHEDULE_MIN;
    for (const episode of this.repo.episodes()) {
      const sched = episode.schedule ? Date.parse(episode.schedule) : 0;
      if (!sched) continue;
      if (!eveningCheckDue(sched, now, nextSweep)) continue;
      if (this.repo.getMeta(`eve:${episode.id}`)) continue;
      const targets = this.repo
        .getTasks(episode.id)
        .filter(
          (task) =>
            task.state === "planned" &&
            !disabled.has(task.platform) &&
            (!OPTIONAL_PLATFORMS.has(task.platform) ||
              optedIn.has(task.platform)),
        )
        .map((task) => task.platform);
      if (!targets.length) continue;
      const result = await this.actions.checkPlatforms(targets).catch((error) => {
        logError("晚间登录预检出错", error);
        return null;
      });
      if (!result) continue;
      this.repo.setMeta(`eve:${episode.id}`, String(now));
      const bad = targets.filter((platform) => !result[platform]?.ok);
      const when = episode.schedule!.replace("T", " ").slice(0, 16);
      if (!bad.length) {
        await notify(
          settings,
          `🌙 ${episode.name}\n定于 ${when} 发布，${targets.length} 个平台登录都正常`,
        );
      } else {
        await notify(
          settings,
          `🌙 ${episode.name}\n定于 ${when} 发布，请提前登录这些平台：${bad
            .map((platform) => NAMES[platform] ?? platform)
            .join("、")}`,
        );
      }
    }
  }

  private async watchPublications(): Promise<void> {
    while (!this.runtime.isStopped()) {
      try {
        const nextWake = await this.checkPublicationsOnce();
        await this.runtime.waitUntil(nextWake);
      } catch (error) {
        if (this.runtime.isStopped()) break;
        logError("定时发布监听出错", error);
        await this.runtime.waitUntil(Date.now() + SCHEDULE_MIN);
      }
    }
  }

  private async watchEveningPreflight(): Promise<void> {
    while (!this.runtime.isStopped()) {
      try {
        await this.checkEveningPreflightOnce();
      } catch (error) {
        if (this.runtime.isStopped()) break;
        logError("晚间预检循环出错", error);
      }
      await this.runtime.waitUntil(Date.now() + 5 * SCHEDULE_MIN);
    }
  }

  /**
   * 单次综合巡检入口（保留供测试与手动触发使用）。
   */
  async tick(): Promise<void> {
    const now = Date.now();
    await this.checkEveningPreflightOnce(now);
    await this.checkPublicationsOnce(now);
    await this.checkDaemon(now);
  }
}
