import fs from "node:fs";
import path from "node:path";
import type {
  PublishEpisode,
  PublishMetric,
  PublishRepository,
  PublishSample,
  PublishTask,
} from "@maitian/db";
import type {
  PublishConfigService,
  PublishSettings,
} from "./config.js";
import { PublishReviewService, type PublishReviewResult } from "./review.js";
import { buildSalesSummary } from "./sales.js";
import { publishAccountTargets } from "./accounts.js";

const NAMES: Record<string, string> = {
  bilibili: "B站",
  xhs: "小红书",
  douyin: "抖音",
  channels: "视频号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
  wechat: "公众号",
  zsz: "知识站",
};

const ACTION_CN: Record<string, string> = {
  links: "取链接",
  mark: "标记",
  "login-expired": "登录过期",
  upload: "上传",
  fill: "填写",
  submit: "提交",
  verify: "核对",
  state: "状态",
  "start-batch": "开跑",
  plan: "登记计划",
  "manual-submit": "手动提交",
  "metrics-error": "采集出错",
  "screenshot-error": "截图失败",
  "article-job": "长文",
  "deferred-run": "自动建课",
};

const LEARN_URL =
  "https://www.mdldm.club/ai-course-promotion?utm_source=maitian&utm_medium=app&utm_campaign=maitian-board";

const STATE_CN: Record<string, string> = {
  planned: "计划中",
  pending: "等待",
  running: "处理中",
  filled: "已填写",
  awaiting_user: "待你点发布",
  scheduled: "已定时",
  published: "已发布",
  failed: "异常",
  not_logged_in: "未登录",
  stopped: "已停止",
  skipped: "已跳过",
};

function siteActive(
  site: Record<string, unknown> | null | undefined,
): boolean {
  return Boolean(site && site.enabled !== false);
}

function siteSales(
  site: Record<string, unknown> | null | undefined,
): boolean {
  return Boolean(
    site && (site.salesOnly === true || site.provider === "xiaoe"),
  );
}

const DAY = 864e5;
const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

export interface LegacyPublishCopy {
  title: string;
  body: string;
  tags: string[];
  covers: string[];
}

export interface LegacyPublishTask {
  platform: string;
  name: string;
  state: string;
  stateCn: string;
  detail: string;
  url: string;
  updatedAt: string;
  m: {
    day: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
    extra: Record<string, unknown>;
  } | null;
  publishedAt: string;
  publishedTitle: string;
  copy?: LegacyPublishCopy;
  shot?: boolean;
}

export interface LegacyPublishReview {
  age: number;
  partial: boolean;
  views: number;
  ints: number;
  rows: Array<{ p: string; views: number; inter: number }>;
  prev: {
    nick: string;
    views: number;
    rows: Array<{ p: string; views: number }>;
  } | null;
  fans: number;
  conv: PublishReviewResult["conv"];
}

export interface LegacyPublishEpisode {
  id: string;
  episode: number | null;
  name: string;
  short: string;
  nick: string;
  schedule: string | null;
  publishAt: string;
  createdAt: string;
  dir: string;
  covers: string[];
  coverVer: string;
  durationSec: number;
  tasks: LegacyPublishTask[];
  views: number;
  inter: number;
  campaign: string;
  siteOn: boolean;
  siteSalesOnly: boolean;
  siteName: string;
  platforms: string[];
  reviews?: LegacyPublishReview[];
  samples?: PublishSample[];
}

function shortName(name: string): string {
  return name.split(/[｜|]/)[0]?.trim() ?? name;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readProject(dir: string): Record<string, unknown> | null {
  try {
    return asRecord(
      JSON.parse(fs.readFileSync(path.join(dir, "publish.json"), "utf8")),
    );
  } catch {
    return null;
  }
}

function parseTime(raw: unknown): number {
  if (raw == null || raw === "") return NaN;
  const value = String(raw);
  const normalized = value.replace(" ", "T");
  if (/[zZ]$|[+-]\d\d:?\d\d$/.test(normalized))
    return Date.parse(normalized);
  return Date.parse(
    normalized + (normalized.length === 16 ? ":00+08:00" : "+08:00"),
  );
}

function latestMetrics(metrics: PublishMetric[]): Map<string, PublishMetric> {
  const map = new Map<string, PublishMetric>();
  for (const metric of metrics) {
    if (!map.has(metric.platform)) map.set(metric.platform, metric);
  }
  return map;
}

export class PublishLegacyService {
  private readonly reviewService: PublishReviewService;

  constructor(
    private readonly repo: PublishRepository,
    private readonly config: PublishConfigService,
  ) {
    this.reviewService = new PublishReviewService(repo, config);
  }

  overview() {
    return {
      episodes: this.repo.episodes().map((episode) => this.view(episode)),
      now: new Date().toISOString(),
    };
  }

  traffic() {
    const settings = this.config.get();
    const site = settings.site;
    let accountTraffic:
      | (ReturnType<PublishRepository["accountTraffic"]> & {
          accounts: Array<{
            id: string;
            platform: string;
            name: string;
            accountId?: string;
          }>;
          direct: boolean;
        })
      | null = null;
    let accountError = "";
    try {
      const targets = publishAccountTargets(settings);
      accountTraffic = {
        ...this.repo.accountTraffic(targets.map((target) => target.id)),
        accounts: targets.map(({ id, platform, name, accountId }) => ({
          id,
          platform,
          name,
          accountId,
        })),
        direct: settings.driver === "direct",
      };
    } catch (error) {
      accountError =
        error instanceof Error ? error.message : String(error);
    }
    return {
      episodes: this.repo
        .episodes()
        .sort((a, b) => (b.episode ?? 0) - (a.episode ?? 0))
        .map((episode) => this.view(episode)),
      followers: this.repo.followers({ days: 40 }).map((follower) => ({
        day: follower.day,
        platform: follower.platform,
        total: follower.total,
        gain: follower.gain,
        loss: follower.loss,
        source: follower.source,
      })),
      samples: this.repo.allSamples(100000).map((sample) => ({
        ts: sample.ts,
        episode_id: sample.episodeId,
        platform: sample.platform,
        views: sample.views,
      })),
      platforms: this.platforms(),
      siteOn: siteActive(site),
      siteSalesOnly: siteActive(site) && siteSales(site),
      siteName: siteActive(site) ? String(site?.name ?? "") : "",
      accountTraffic,
      accountError,
      now: new Date().toISOString(),
    };
  }

  widgetData() {
    const settings = this.config.get();
    const order = [
      "bilibili",
      "douyin",
      "xhs",
      "channels",
      "youtube",
      "x",
      "instagram",
      "threads",
    ];
    const rows = this.repo.followers({ days: 40 });
    const by: Record<string, typeof rows> = {};
    for (const row of rows) (by[row.platform] ??= []).push(row);
    const today = new Date().toLocaleDateString("sv-SE");
    const ago = (day: string, n: number) => {
      const date = new Date(`${day}T12:00:00`);
      date.setDate(date.getDate() - n);
      return date.toLocaleDateString("sv-SE");
    };
    const stat = (platform: string) => {
      const list = by[platform];
      if (!list?.length) return null;
      const last = list[list.length - 1]!;
      const previous = [...list]
        .reverse()
        .find((row) => row.day < last.day);
      const weekRow =
        [...list]
          .reverse()
          .find((row) => row.day <= ago(last.day, 7)) ??
        (list[0] !== last ? list[0] : null);
      return {
        id: platform,
        name: this.platformName(platform),
        total: last.total ?? 0,
        today:
          last.day === today && previous
            ? (last.total ?? 0) - (previous.total ?? 0)
            : 0,
        week: weekRow
          ? (last.total ?? 0) - (weekRow.total ?? 0)
          : 0,
        day: last.day,
      };
    };
    const platforms = order
      .map(stat)
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
    const sum = (key: "total" | "today" | "week") =>
      platforms.reduce((total, row) => total + row[key], 0);
    const site = settings.site;
    const activeSite = siteActive(site);
    const siteDay =
      activeSite && siteSales(site)
        ? (this.repo.siteDaily(400).at(-1)?.day ?? today)
        : today;
    const days = activeSite
      ? this.repo
          .siteDaily(400)
          .filter(
            (day) => day.day >= ago(siteDay, 6) && day.day <= siteDay,
          )
      : [];
    const salesTotal = (key: "orders" | "revenue" | "refund") =>
      days.length === 7 &&
      days.every((day) => day[key] != null && Number.isFinite(day[key]))
        ? days.reduce(
            (total, day) =>
              total + Math.round((day[key] as number) * 100),
            0,
          ) / 100
        : null;
    const revenue = salesTotal("revenue");
    const refund = salesTotal("refund");
    const zsz = stat("zsz");
    const published = this.repo
      .episodes()
      .filter(
        (episode) =>
          episode.schedule &&
          Date.parse(episode.schedule) <= Date.now(),
      )
      .sort(
        (a, b) =>
          Date.parse(b.schedule!) - Date.parse(a.schedule!),
      )[0];
    const latest = published ? this.view(published) : null;
    return {
      name: settings.name || "麦田",
      owner: settings.web?.owner || "",
      avatar: Boolean(settings.web?.avatar),
      fans: {
        total: sum("total"),
        today: sum("today"),
        week: sum("week"),
      },
      platforms,
      latest: latest
        ? {
            title: latest.short,
            nick: latest.nick,
            views: latest.views,
            inter: latest.inter,
            hours: Math.round(
              (Date.now() -
                Date.parse(published!.schedule!)) /
                36e5,
            ),
          }
        : null,
      site: activeSite
        ? siteSales(site)
          ? {
              name: site?.name ?? "",
              salesOnly: true,
              dataThrough: days.length ? siteDay : null,
              orders: salesTotal("orders"),
              revenue,
              refund,
              net:
                revenue != null && refund != null
                  ? Math.round((revenue - refund) * 100) / 100
                  : null,
            }
          : {
              name: site?.name ?? "",
              users: zsz?.total ?? null,
              reg: days.reduce(
                (total, day) => total + (day.reg ?? 0),
                0,
              ),
              vip: days.reduce(
                (total, day) => total + (day.vip ?? 0),
                0,
              ),
              revenue: days.reduce(
                (total, day) => total + (day.revenue ?? 0),
                0,
              ),
            }
        : null,
      metricsDay: this.repo.getMeta("metricsDay") ?? "",
      now: new Date().toISOString(),
    };
  }

  convert() {
    const settings = this.config.get();
    const site = settings.site;
    const siteOn = siteActive(site);
    const siteSalesOnly = siteOn && siteSales(site);
    const days = this.repo.siteDaily(400);
    const sales =
      siteOn && siteSalesOnly
        ? buildSalesSummary({
            days: days.map((day) => ({
              day: day.day,
              orders: day.orders,
              revenue: day.revenue,
              refund: day.refund,
            })),
            orders: this.repo.siteOrders(100),
            syncedAt: this.repo.getMeta("siteLiveSyncedAt"),
            ordersSyncedAt: this.repo.getMeta("siteOrdersSyncedAt"),
            error: this.repo.getMeta("siteError") ?? "",
            ordersError: this.repo.getMeta("siteOrdersError") ?? "",
          })
        : null;
    return {
      episodes: this.repo
        .episodes()
        .sort((a, b) => (b.episode ?? 0) - (a.episode ?? 0))
        .map((episode) => this.view(episode)),
      siteOn,
      siteSalesOnly,
      siteName: siteOn ? String(site?.name ?? "") : "",
      siteLogo: siteOn && Boolean(site?.logo),
      learn: settings.learnLinks === false ? "" : LEARN_URL,
      site: {
        days,
        channels: siteOn && !siteSalesOnly ? this.repo.siteChannels() : [],
        campaigns:
          siteOn && !siteSalesOnly ? this.repo.siteCampaigns() : [],
        campaignsOn:
          siteOn && !siteSalesOnly &&
          this.repo.getMeta("siteCampaigns") === "on",
        ...(sales ? { sales } : {}),
      },
      now: new Date().toISOString(),
    };
  }

  async system() {
    const settings = this.config.get();
    const site = settings.site;
    const siteDays = this.repo.siteDaily(400);
    const cutoff = new Date(Date.now() - 7 * 864e5)
      .toISOString()
      .slice(0, 10);
    const recentSiteDays = siteDays.filter(
      (day) => day.day >= cutoff,
    );
    const summary =
      siteActive(site) && !siteSales(site)
        ? {
            reg: recentSiteDays.reduce(
              (total, day) => total + (day.reg ?? 0),
              0,
            ),
            revenue: recentSiteDays.reduce(
              (total, day) => total + (day.revenue ?? 0),
              0,
            ),
          }
        : null;
    return {
      health: await this.health(settings),
      episodes: this.repo
        .episodes()
        .sort((a, b) => (b.episode ?? 0) - (a.episode ?? 0))
        .map((episode) => this.view(episode)),
      feed: this.feed(),
      actions: [],
      siteOn: siteActive(site),
      siteName: siteActive(site) ? String(site?.name ?? "") : "",
      siteSalesOnly: siteActive(site) && siteSales(site),
      siteError: this.repo.getMeta("siteError") ?? "",
      integrations: {
        feishu: {
          webhook: settings.feishuWebhook || "",
          login: settings.web?.login === "feishu",
          lastTest: this.metaJson("integrations.feishu.lastTest"),
        },
        site: {
          enabled: siteActive(site),
          salesOnly: siteActive(site) && siteSales(site),
          shopName: String(site?.shopName ?? ""),
          name: String(site?.name ?? ""),
          base: String(site?.base ?? ""),
          adminPath: String(site?.adminPath ?? "/admin"),
          coursesApi: String(
            site?.coursesApi ?? "/api/courses?admin=1",
          ),
          dashboardApi: String(
            site?.dashboardApi ?? "/api/admin/dashboard",
          ),
          coursePath: String(
            site?.coursePath ?? "/series/{seriesId}?courseId={id}",
          ),
          logo: String(site?.logo ?? ""),
          lastTest: this.metaJson("integrations.site.lastTest"),
          summary,
        },
      },
      bilibiliAccounts: (Array.isArray(
        (settings as Record<string, unknown>).bilibiliAccounts,
      )
        ? ((settings as Record<string, unknown>)
            .bilibiliAccounts as Array<Record<string, unknown>>)
        : []
      )
        .filter((account) => !account.removed)
        .map(({ id, name, uid, enabled }) => ({
          id: String(id ?? ""),
          name: String(name ?? ""),
          uid: String(uid ?? ""),
          enabled: enabled !== false,
        })),
      now: new Date().toISOString(),
    };
  }

  private metaJson(key: string): unknown {
    const value = this.repo.getMeta(key);
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }

  private async health(settings: PublishSettings) {
    const platforms = this.platforms();
    const basePlatforms = [
      "bilibili",
      "douyin",
      "xhs",
      "channels",
      "youtube",
      "x",
      "instagram",
      "threads",
      ...(platforms.includes("wechat") ? ["wechat"] : []),
    ];
    return {
      webOnly: false,
      nas: Boolean(settings.rootPath && fs.existsSync(settings.rootPath)),
      chrome: await this.chromeUp(settings.chromePort),
      metricsDay: this.repo.getMeta("metricsDay") ?? "",
      doctorDay: this.repo.getMeta("doctorDay") ?? "",
      platforms: basePlatforms.map((platform) => ({
        id: platform,
        name: NAMES[platform] ?? platform,
        state: this.repo.getMeta(`login:${platform}`) ?? "",
        reason: this.repo.getMeta(`loginReason:${platform}`) ?? "",
        day: this.repo.getMeta(`loginDay:${platform}`) ?? "",
        disabled: (settings.disabled ?? []).includes(platform),
      })),
    };
  }

  async board() {
    const settings = this.config.get();
    const site = settings.site;
    const siteOn = siteActive(site);
    const siteSalesOnly = siteOn && siteSales(site);
    const days = this.repo.siteDaily(400);
    const sales =
      siteOn && siteSalesOnly
        ? buildSalesSummary({
            days: days.map((day) => ({
              day: day.day,
              orders: day.orders,
              revenue: day.revenue,
              refund: day.refund,
            })),
            orders: this.repo.siteOrders(100),
            syncedAt: this.repo.getMeta("siteLiveSyncedAt"),
            ordersSyncedAt: this.repo.getMeta("siteOrdersSyncedAt"),
            error: this.repo.getMeta("siteError") ?? "",
            ordersError: this.repo.getMeta("siteOrdersError") ?? "",
          })
        : null;
    return {
      name: settings.name,
      siteOn,
      siteSalesOnly,
      siteName: siteOn ? String(site?.name ?? "") : "",
      siteLogo: siteOn && Boolean(site?.logo),
      learn: settings.learnLinks === false ? "" : LEARN_URL,
      driver: settings.driver,
      episodes: this.repo
        .episodes()
        .sort((a, b) => (b.episode ?? 0) - (a.episode ?? 0))
        .map((episode) => this.view(episode)),
      actions: [],
      site: {
        days,
        channels: siteOn && !siteSalesOnly ? this.repo.siteChannels() : [],
        campaigns:
          siteOn && !siteSalesOnly ? this.repo.siteCampaigns() : [],
        campaignsOn:
          siteOn && !siteSalesOnly &&
          this.repo.getMeta("siteCampaigns") === "on",
        ...(sales ? { sales } : {}),
      },
      metrics: this.repo.allMetrics(100000).map((metric) => ({
        day: metric.day,
        episode_id: metric.episodeId,
        platform: metric.platform,
        views: metric.views,
        likes: metric.likes,
        comments: metric.comments,
        favorites: metric.favorites,
        shares: metric.shares,
      })),
      followers: this.repo.followers({ days: 40 }).map((follower) => ({
        day: follower.day,
        platform: follower.platform,
        total: follower.total,
        gain: follower.gain,
        loss: follower.loss,
        source: follower.source,
      })),
      samples: this.repo.allSamples(100000).map((sample) => ({
        ts: sample.ts,
        episode_id: sample.episodeId,
        platform: sample.platform,
        views: sample.views,
      })),
      feed: this.feed(),
      health: await this.health(settings),
      now: new Date().toISOString(),
    };
  }

  private feed() {
    const episodes = new Map(
      this.repo.episodes().map((episode) => [episode.id, episode]),
    );
    return this.repo.recentLogsAll(14).map((log) => {
      let result = log.result || "";
      try {
        const parsed = JSON.parse(result) as Record<string, unknown>;
        result = String(parsed.status ?? parsed.note ?? "");
      } catch {
        // Plain text results are shown as-is.
      }
      const episode = episodes.get(log.episodeId);
      return {
        ts: log.ts,
        episode: episode?.episode ?? "",
        nick: episode ? this.nickOf(episode) : "",
        platform: log.platform
          ? (NAMES[log.platform] ?? log.platform)
          : "",
        action: ACTION_CN[log.action] ?? log.action,
        result: STATE_CN[result] ?? String(result).slice(0, 40),
      };
    });
  }

  private async chromeUp(port: number): Promise<boolean> {
    try {
      const response = await fetch(
        `http://127.0.0.1:${port || 9333}/json/version`,
        { signal: AbortSignal.timeout(800) },
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  episode(id: string) {
    const episode = this.repo.getEpisode(id);
    if (!episode) return null;
    const view = this.view(episode, true);
    const snapshot = this.repo.getSnapshot(id);
    return {
      ...view,
      logs: this.repo.recentLogs(id, 200),
      metrics: this.repo.metricsForEpisode(id, 2000),
      samples: this.repo.samplesForEpisode(id, 5000),
      reviews: this.reviewsFor(episode, view.campaign),
      snapshotAt: snapshot?.takenAt ?? null,
      files: this.files(episode),
    };
  }

  cover(
    episodeId: string,
    key: string,
  ): { file: string; mime: string } | null {
    const episode = this.repo.getEpisode(episodeId);
    if (!episode) return null;
    const dir = this.dirOf(episode);
    const project = readProject(dir);
    const covers = asRecord(project?.covers);
    const relative = String(covers[key] ?? covers["4x3"] ?? covers["3x4"] ?? "");
    if (!relative) return null;
    const root = path.resolve(dir);
    const file = path.resolve(root, relative);
    if (file !== root && !file.startsWith(root + path.sep)) return null;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    return {
      file,
      mime: MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    };
  }

  private view(
    episode: PublishEpisode,
    full = false,
  ): LegacyPublishEpisode {
    const dir = this.dirOf(episode);
    const project = readProject(dir);
    const platforms = asRecord(project?.platforms);
    const metrics = latestMetrics(this.repo.metricsForEpisode(episode.id, 1000));
    const tasks = this.repo.getTasks(episode.id);
    let views = 0;
    let inter = 0;
    const legacyTasks: LegacyPublishTask[] = tasks.map((task) => {
      const metric = metrics.get(task.platform) ?? null;
      if (metric) {
        views += metric.views ?? 0;
        inter +=
          (metric.likes ?? 0) +
          (metric.comments ?? 0) +
          (metric.favorites ?? 0) +
          (metric.shares ?? 0);
      }
      const platform = asRecord(platforms[task.platform]);
      const base: LegacyPublishTask = {
        platform: task.platform,
        name: this.platformName(task.platform),
        state: task.state,
        stateCn: STATE_CN[task.state] ?? task.state,
        detail: task.detail,
        url: task.url ?? "",
        updatedAt: task.updatedAt,
        m: metric
          ? {
              day: metric.day,
              views: metric.views,
              likes: metric.likes,
              comments: metric.comments,
              favorites: metric.favorites,
              shares: metric.shares,
              extra: metric.extra,
            }
          : null,
        publishedAt:
          task.publishedAt ?? String(platform.published_at ?? ""),
        publishedTitle:
          task.publishedTitle ?? String(platform.published_title ?? ""),
      };
      if (full) {
        const tags = Array.isArray(platform.tags)
          ? platform.tags
          : Array.isArray(platform.topics)
            ? platform.topics
            : [];
        const covers = Array.isArray(platform.covers)
          ? platform.covers
          : [];
        base.copy = {
          title: String(platform.title ?? platform.shortTitle ?? ""),
          body: String(
            platform.desc ??
              platform.body ??
              platform.text ??
              platform.description ??
              "",
          ),
          tags: tags.map(String),
          covers: covers.map(String),
        };
        base.shot = fs.existsSync(
          path.join(dir, "发布档案", `${task.platform}.jpg`),
        );
      }
      return base;
    });

    const covers = Object.keys(asRecord(project?.covers));
    let coverMtime = 0;
    let coverSize = 0;
    for (const key of covers) {
      try {
        const file = path.resolve(dir, String(asRecord(project?.covers)[key]));
        const stat = fs.statSync(file);
        coverMtime = Math.max(coverMtime, Math.round(stat.mtimeMs));
        coverSize += stat.size;
      } catch {
        // Missing cover file is allowed; the page will show its placeholder.
      }
    }
    const coverVer = coverMtime
      ? Math.round(coverMtime / 1000).toString(36) +
        "-" +
        coverSize.toString(36)
      : "";

    const publishedTimes = legacyTasks
      .map((task) => parseTime(task.publishedAt))
      .filter((value) => Number.isFinite(value));
    const publishAt = publishedTimes.length
      ? new Date(Math.min(...publishedTimes)).toISOString()
      : "";
    const campaign =
      (JSON.stringify(platforms).match(/utm_campaign=([\w-]+)/) ?? [])[1] ??
      "";

    return {
      id: episode.id,
      episode: episode.episode,
      name: episode.name,
      short: shortName(episode.name),
      nick: this.nickOf(episode),
      schedule: episode.schedule,
      publishAt,
      createdAt: episode.createdAt,
      dir: episode.dir,
      covers,
      coverVer,
      durationSec: Number(project?.durationSec ?? 0) || 0,
      tasks: legacyTasks,
      views,
      inter,
      campaign,
      siteOn: siteActive(this.config.get().site),
      siteSalesOnly:
        siteActive(this.config.get().site) &&
        siteSales(this.config.get().site),
      siteName: siteActive(this.config.get().site)
        ? String(this.config.get().site?.name ?? "")
        : "",
      platforms: this.platforms(),
    };
  }

  private platforms(): string[] {
    const settings = this.config.get();
    const disabled = new Set(settings.disabled ?? []);
    const hasWechat = (settings.batches ?? [])
      .flat()
      .includes("wechat");
    const site = settings.site;
    return [
      "bilibili",
      "douyin",
      "xhs",
      "channels",
      "wechat",
      "youtube",
      "x",
      "instagram",
      "threads",
      "zsz",
    ].filter(
      (platform) =>
        !disabled.has(platform) &&
        (platform !== "wechat" || hasWechat) &&
        (platform !== "zsz" ||
          (siteActive(site) && !siteSales(site))),
    );
  }

  private reviewsFor(
    episode: PublishEpisode,
    campaign: string,
  ): LegacyPublishReview[] {
    if (
      !this.repo
        .getTasks(episode.id)
        .some((task) => task.state === "published")
    )
      return [];
    const t0 = Date.parse(episode.schedule ?? episode.createdAt);
    const now = Date.now();
    return [1, 3, 7]
      .filter((age) => now >= t0 + age * DAY || age === 1)
      .map((age) => {
        const review = this.reviewService.review(episode, age, {
          campaign,
          nickOf: (target) => this.nickOf(target),
        });
        return {
          age,
          partial: now < t0 + age * DAY,
          views: review.cur.views,
          ints: review.cur.ints,
          rows: review.cur.rows.map((row) => ({
            p: row.p,
            views: row.m.views,
            inter:
              row.m.likes +
              row.m.comments +
              row.m.favorites +
              row.m.shares,
          })),
          prev: review.prev
            ? {
                nick: review.prev.nick,
                views: review.prev.views,
                rows: review.prev.rows.map((row) => ({
                  p: row.p,
                  views: row.m.views,
                })),
              }
            : null,
          fans: review.fans.sum,
          conv: review.conv,
        };
      });
  }

  private nickOf(episode: PublishEpisode): string {
    const project = readProject(this.dirOf(episode));
    return String(project?.nick ?? shortName(episode.name));
  }

  private platformName(platform: string): string {
    if (platform === "zsz") {
      const site = this.config.get().site;
      return siteActive(site)
        ? String(site?.name ?? NAMES.zsz ?? "知识站")
        : (NAMES.zsz ?? "知识站");
    }
    return NAMES[platform] ?? platform;
  }

  shot(
    episodeId: string,
    platform: string,
  ): { file: string; mime: string } | null {
    const episode = this.repo.getEpisode(episodeId);
    if (!episode) return null;
    const file = path.join(
      this.dirOf(episode),
      "发布档案",
      `${path.basename(platform)}.jpg`,
    );
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    return { file, mime: "image/jpeg" };
  }

  private dirOf(episode: PublishEpisode): string {
    if (path.isAbsolute(episode.dir)) return episode.dir;
    const root = this.config.get().rootPath;
    return root ? path.resolve(root, episode.dir) : path.resolve(episode.dir);
  }

  private files(episode: PublishEpisode): string[] {
    const dir = this.dirOf(episode);
    return ["成片.mp4", "字幕.srt", "发布素材.md", "publish.json", "发布记录.json"].filter(
      (file) => fs.existsSync(path.join(dir, file)),
    );
  }
}
