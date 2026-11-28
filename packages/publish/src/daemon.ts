import type { PublishRepository } from "@maitian/db";
import type { PublishActions } from "./actions.js";
import type { PublishConfigService } from "./config.js";
import { notify } from "./feishu.js";
import { articleAvailable, X_ARTICLE_LEAD_MINUTES } from "./article.js";
import { PublishReviewService } from "./review.js";

const MIN = 60000;
const ZSZ_LEAD = 30;
const DAY = 864e5;

const NAMES: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
  channels: "视频号",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
  zsz: "知识站",
};

export class PublishDaemon {
  private timer: NodeJS.Timeout | null = null;
  private readonly reviews: PublishReviewService;

  constructor(
    private readonly repo: PublishRepository,
    private readonly config: PublishConfigService,
    private readonly actions: PublishActions,
  ) {
    this.reviews = new PublishReviewService(repo, config);
  }

  start(intervalMs = 5 * MIN): void {
    if (this.timer) return;
    const run = () => {
      void this.tick().catch((error) => {
        console.error(
          "发布守护循环出错：",
          error instanceof Error ? error.message : error,
        );
      });
    };
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private every(key: string, ms: number): boolean {
    const last = Number(this.repo.getMeta(key) || 0);
    if (Date.now() - last < ms) return false;
    this.repo.setMeta(key, String(Date.now()));
    return true;
  }

  async tick(): Promise<void> {
    const settings = this.config.get();
    const now = Date.now();
    const day = new Date().toLocaleDateString("zh-CN");
    const chinaDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    if (this.every("scanPlans", 30 * MIN)) {
      const planned = this.actions.scanPlans();
      if (planned.length)
        await notify(
          settings,
          `🗓 发现新发布计划 ${planned.length} 期\n${planned.join("\n")}`,
        );
    }
    if (
      (settings.site?.salesOnly ||
        settings.site?.provider === "xiaoe") &&
      this.every("siteSalesAttempt", 10 * MIN)
    ) {
      await this.actions
        .syncSales({
          history:
            this.repo.getMeta("siteHistoryDay") !== chinaDay,
        })
        .catch((error) => {
          console.error(
            "小鹅通销售同步出错：",
            error instanceof Error ? error.message : error,
          );
        });
    }
    const episodes = this.repo
      .episodes()
      .filter(
        (episode) =>
          now - Date.parse(episode.createdAt) < 14 * 864e5,
      );

    for (const episode of episodes) {
      const tasks = this.repo
        .getTasks(episode.id)
        .filter(
          (task) =>
            task.platform !== "zsz" ||
            (settings.site &&
              settings.site.enabled !== false &&
              !settings.site.salesOnly),
        );
      if (!tasks.length) continue;
      const schedule = episode.schedule
        ? Date.parse(episode.schedule)
        : 0;
      const siteActive = Boolean(
        settings.site &&
          settings.site.enabled !== false &&
          !settings.site.salesOnly &&
          settings.site.provider !== "xiaoe",
      );
      const zsz = tasks.find((task) => task.platform === "zsz");
      if (
        siteActive &&
        zsz?.state === "pending" &&
        schedule &&
        now >= schedule - ZSZ_LEAD * MIN &&
        now < schedule + 6 * 60 * MIN &&
        this.every(`zszrun:${episode.id}`, 20 * MIN)
      ) {
        this.repo.log(
          episode.id,
          "zsz",
          "deferred-run",
          "定时前自动建课",
        );
        await this.actions
          .publishEpisode(episode.dir, { only: ["zsz"] })
          .catch((error) => {
            console.error(
              "知识站定时建课出错：",
              error instanceof Error ? error.message : error,
            );
          });
      }
      if (
        siteActive &&
        zsz?.state === "scheduled" &&
        this.every(`zszcheck:${episode.id}`, 10 * MIN)
      ) {
        await this.actions
          .checkZsz(episode.id)
          .catch((error) => {
            console.error(
              "知识站上线检查出错：",
              error instanceof Error ? error.message : error,
            );
          });
      }
      const waiting = tasks.filter(
        (task) => task.state === "awaiting_user",
      );
      const xTask = tasks.find((task) => task.platform === "x");
      if (
        xTask?.state === "scheduled" &&
        schedule &&
        now >= schedule - X_ARTICLE_LEAD_MINUTES * MIN &&
        now <= schedule + 20 * MIN &&
        articleAvailable(settings) &&
        !this.repo.getMeta(`xart:${episode.id}`)
      ) {
        this.repo.setMeta(`xart:${episode.id}`, String(now));
        await this.actions
          .startXArticle(episode.id)
          .catch((error) => {
            console.error(
              "X 长文脚本启动出错：",
              error instanceof Error ? error.message : error,
            );
          });
      }
      if (
        waiting.length &&
        this.every(`remind:${episode.id}`, 20 * MIN)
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
        if (still.length && !changed.changed)
          await notify(
            settings,
            `⏰ ${episode.name}\n还在等你点发布：${still
              .map((task) => NAMES[task.platform] ?? task.platform)
              .join("、")}${
              schedule
                ? `\n定时时间 ${episode.schedule!.replace("T", " ").slice(0, 16)}`
                : ""
            }`,
          );
      }

      const unsettled = tasks.filter(
        (task) =>
          task.state === "scheduled" ||
          (task.state === "published" &&
            !task.url &&
            task.platform !== "channels"),
      );
      if (
        unsettled.length &&
        (!schedule || now > schedule + 5 * MIN) &&
        now < (schedule || Date.parse(episode.createdAt)) + 24 * 3600e3 &&
        this.every(`sync:${episode.id}`, 30 * MIN)
      ) {
        await this.actions
          .syncEpisode(
            episode.id,
            unsettled.map((task) => task.platform),
            { quiet: true },
          )
          .catch((error) => {
            console.error(
              "守护进程 sync 出错：",
              error instanceof Error ? error.message : error,
            );
          });
        const left = this.repo
          .getTasks(episode.id)
          .filter((task) => task.state === "scheduled");
        if (!left.length && !this.repo.getMeta(`done:${episode.id}`)) {
          this.repo.setMeta(`done:${episode.id}`, "1");
          await notify(
            settings,
            `🎉 ${episode.name}\n全部平台已发布`,
          );
        }
      }

      const publishedAt = Date.parse(
        episode.schedule ?? episode.createdAt,
      );
      if (
        now > publishedAt + 30 * MIN &&
        now < publishedAt + 72 * 3600e3 &&
        this.repo
          .getTasks(episode.id)
          .some((task) => task.state === "published") &&
        this.every(
          `sample:${episode.id}`,
          (settings.sampleHours || 6) * 60 * MIN,
        )
      ) {
        await this.actions
          .collectMetrics(episode.id, { notifyReport: false })
          .catch((error) => {
            console.error(
              "加密采样出错：",
              error instanceof Error ? error.message : error,
            );
          });
      }
    }

    for (const platform of settings.keepAlive ?? []) {
      if ((settings.disabled ?? []).includes(platform)) continue;
      if (
        !this.every(
          `keep:${platform}`,
          (settings.keepAliveMinutes || 60) * MIN,
        )
      )
        continue;
      await this.actions
        .checkKeepAlive([platform])
        .catch((error) => {
          console.error(
            "登录保活出错：",
            error instanceof Error ? error.message : error,
          );
        });
    }

    if (
      new Date().getHours() >= 10 &&
      this.repo.getMeta("metricsDay") !== day
    ) {
      this.repo.setMeta("metricsDay", day);
      await this.actions.collectAllMetrics().catch((error) => {
        console.error(
          "流量采集出错：",
          error instanceof Error ? error.message : error,
        );
      });
      if (
        settings.site &&
        settings.site.enabled !== false &&
        !settings.site.salesOnly &&
        settings.site.provider !== "xiaoe" &&
        this.every("siteDaily", 24 * 60 * MIN)
      )
        await this.actions.syncSite().catch((error) => {
          console.error(
            "知识站同步出错：",
            error instanceof Error ? error.message : error,
          );
        });
      try {
        const messages = this.reviews.due((key) => {
          if (this.repo.getMeta(key)) return false;
          this.repo.setMeta(key, String(Date.now()));
          return true;
        });
        for (const message of messages) await notify(settings, message);
      } catch (error) {
        console.error(
          "复盘通知出错：",
          error instanceof Error ? error.message : error,
        );
      }
    }

    if (new Date().getHours() >= 20) {
      for (const episode of this.repo.episodes()) {
        const schedule = episode.schedule
          ? Date.parse(episode.schedule)
          : 0;
        if (!schedule) continue;
        const ahead = schedule - now;
        if (ahead < 6 * 3600e3 || ahead > 30 * 3600e3) continue;
        if (
          !this.repo
            .getTasks(episode.id)
            .some((task) => task.state === "planned") ||
          this.repo.getMeta(`eve:${episode.id}`)
        )
          continue;
        this.repo.setMeta(`eve:${episode.id}`, String(now));
        const result = await this.actions
          .checkPlatforms([])
          .catch(() => null);
        if (!result) continue;
        const bad = Object.entries(result)
          .filter(([, value]) => !value.ok)
          .map(([platform]) => platform);
        if (!bad.length)
          await notify(
            settings,
            `🌙 ${episode.name}\n明早 ${episode.schedule!.slice(
              11,
              16,
            )} 发布，${Object.keys(result).length} 个平台登录都正常`,
          );
        else
          await notify(
            settings,
            `🌙 ${episode.name}\n明早 ${episode.schedule!.slice(
              11,
              16,
            )} 发布，先检查这些平台登录：${bad
              .map((platform) => NAMES[platform] ?? platform)
              .join("、")}`,
          );
      }
    }

    if (
      new Date().getHours() >= 9 &&
      this.repo.getMeta("doctorDay") !== day
    ) {
      this.repo.setMeta("doctorDay", day);
      const result = await this.actions
        .checkPlatforms([])
        .catch(() => null);
      if (result) {
        const bad = Object.entries(result).filter(
          ([, value]) => !value.ok,
        );
        if (bad.length)
          await notify(
            settings,
            `🩺 发布中控体检\n${Object.entries(result)
              .map(
                ([platform, value]) =>
                  `${NAMES[platform] ?? platform}：${
                    value.ok
                      ? "✅ 已登录"
                      : `❌ ${value.reason ?? "未登录"}`
                  }`,
              )
              .join("\n")}`,
          );
      }
    }
  }
}
