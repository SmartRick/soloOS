import { randomBytes } from "node:crypto";
import type {
  PublishEpisode,
  PublishMetric,
  PublishRepository,
  PublishTask,
} from "@maitian/db";
import type { PublishConfigService, PublishSettings } from "./config.js";

export interface PublishEpisodeView {
  episode: PublishEpisode;
  tasks: PublishTask[];
  latestMetrics: PublishMetric[];
  totalViews: number | null;
}

export interface PublishFollowerView {
  platform: string;
  total: number | null;
  day: string;
  gain7d: number | null;
}

export interface PublishOverview {
  configured: boolean;
  settings: PublishSettings;
  counts: Record<string, number>;
  taskStates: Record<string, number>;
  episodeCount: number;
  publishedTasks: number;
  awaitingTasks: number;
  failedTasks: number;
  totalViews: number;
  latestEpisodes: PublishEpisodeView[];
  followers: PublishFollowerView[];
  site: ReturnType<PublishRepository["siteDaily"]>;
  recentLogs: Array<{
    ts: string;
    episodeId: string;
    platform: string;
    action: string;
    result: string;
  }>;
}

function latestMetricsFor(
  metrics: PublishMetric[],
): PublishMetric[] {
  const seen = new Set<string>();
  const output: PublishMetric[] = [];
  for (const metric of metrics) {
    if (seen.has(metric.platform)) continue;
    seen.add(metric.platform);
    output.push(metric);
  }
  return output;
}

function viewsOf(metrics: PublishMetric[]): number | null {
  const values = metrics
    .map((metric) => metric.views)
    .filter((views): views is number => views != null);
  if (!values.length) return null;
  return values.reduce((total, views) => total + views, 0);
}

export class PublishService {
  constructor(
    private readonly repo: PublishRepository,
    private readonly config: PublishConfigService,
  ) {}

  status() {
    const settings = this.config.get();
    return {
      configured: this.config.isConfigured(),
      settings,
      legacyConfigPath: this.config.legacyPath(),
      legacyDbPath: this.config.legacyDbPath(),
      legacyConfigExists: this.config.legacyFileExists(),
      legacyDbExists: this.repo.getMeta("legacyDbImportedAt") != null,
      legacyImportedAt: this.repo.getMeta("legacyDbImportedAt"),
      counts: this.repo.counts(),
    };
  }

  overview(): PublishOverview {
    const episodes = this.repo.episodes();
    const views = episodes.map((episode) => this.view(episode));
    const tasks = views.flatMap((row) => row.tasks);
    const taskStates: Record<string, number> = {};
    for (const task of tasks)
      taskStates[task.state] = (taskStates[task.state] ?? 0) + 1;
    const latestMetrics = views.flatMap((row) => row.latestMetrics);
    const totalViews = latestMetrics.reduce(
      (total, metric) => total + (metric.views ?? 0),
      0,
    );

    const followers = this.followers();
    const settings = this.config.get();
    const counts = this.repo.counts();
    const recentLogs = views
      .slice(0, 8)
      .flatMap((row) =>
        this.repo.recentLogs(row.episode.id, 2).map((log) => ({
          ts: log.ts,
          episodeId: log.episodeId,
          platform: log.platform,
          action: log.action,
          result: log.result,
        })),
      )
      .sort((a, b) => (a.ts < b.ts ? 1 : -1))
      .slice(0, 8);

    return {
      configured: this.config.isConfigured(),
      settings,
      counts,
      taskStates,
      episodeCount: episodes.length,
      publishedTasks: taskStates.published ?? 0,
      awaitingTasks:
        (taskStates.awaiting_user ?? 0) + (taskStates.filled ?? 0),
      failedTasks:
        (taskStates.failed ?? 0) + (taskStates.not_logged_in ?? 0),
      totalViews,
      latestEpisodes: views.slice(0, 6),
      followers,
      site: this.repo.siteDaily(30),
      recentLogs,
    };
  }

  episodes(): PublishEpisodeView[] {
    return this.repo.episodes().map((episode) => this.view(episode));
  }

  traffic() {
    const episodes = this.episodes();
    const followers = this.repo.followers({ days: 90 });
    const latest = new Map<
      string,
      { total: number | null; day: string; gain: number | null }
    >();
    for (const row of followers) {
      const prev = latest.get(row.platform);
      if (!prev || row.day >= prev.day)
        latest.set(row.platform, {
          total: row.total,
          day: row.day,
          gain: row.gain,
        });
    }
    return {
      episodes,
      followers,
      summary: [...latest.entries()].map(([platform, value]) => ({
        platform,
        ...value,
      })),
      totalFollowers: [...latest.values()].reduce(
        (total, value) => total + (value.total ?? 0),
        0,
      ),
      totalViews: episodes.reduce(
        (total, episode) => total + (episode.totalViews ?? 0),
        0,
      ),
    };
  }

  calendar() {
    const episodes = this.episodes().sort((a, b) => {
      const left = a.episode.schedule ?? a.episode.createdAt;
      const right = b.episode.schedule ?? b.episode.createdAt;
      return left < right ? 1 : -1;
    });
    return {
      episodes,
      upcoming: episodes.filter((row) => {
        if (!row.episode.schedule) return false;
        return Date.parse(row.episode.schedule) >= Date.now();
      }),
    };
  }

  sales() {
    const days = this.repo.siteDaily(30);
    const orders = this.repo.siteOrders(30);
    const channels = this.repo.siteChannels();
    const total = (key: keyof (typeof days)[number]) =>
      days.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
    return {
      days,
      orders,
      channels,
      totals: {
        reg: total("reg"),
        vip: total("vip"),
        orders: total("orders"),
        revenue: total("revenue"),
        refund: total("refund"),
        paidUsers: total("paidUsers"),
        visitors: total("visitors"),
      },
    };
  }

  episode(id: string) {
    const episode = this.repo.getEpisode(id);
    if (!episode) return null;
    return {
      ...this.view(episode),
      logs: this.repo.recentLogs(id, 100),
      snapshot: this.repo.getSnapshot(id),
    };
  }

  createEpisode(input: {
    id?: string;
    episode?: number | null;
    name: string;
    dir?: string;
    schedule?: string | null;
    libraryItemId?: number | null;
  }): PublishEpisodeView {
    const id =
      input.id?.trim() ||
      `ep_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    const episode = this.repo.upsertEpisode({
      id,
      episode: input.episode ?? null,
      name: input.name,
      dir: input.dir ?? "",
      schedule: input.schedule ?? null,
      libraryItemId: input.libraryItemId ?? null,
    });
    this.repo.log(id, "", "create", input.name);
    return this.view(episode);
  }

  setTask(
    episodeId: string,
    platform: string,
    state: string,
    detail = "",
    extra: {
      url?: string | null;
      tabId?: number | null;
      publishedAt?: string | null;
      publishedTitle?: string | null;
    } = {},
  ): PublishTask | null {
    if (!this.repo.getEpisode(episodeId)) return null;
    this.repo.setTask(episodeId, platform, state, detail, extra);
    return this.repo.getTask(episodeId, platform);
  }

  updateSettings(patch: unknown): PublishSettings {
    return this.config.update(patch);
  }

  private view(episode: PublishEpisode): PublishEpisodeView {
    const tasks = this.repo.getTasks(episode.id);
    const metrics = this.repo.metricsForEpisode(episode.id, 400);
    const latestMetrics = latestMetricsFor(metrics);
    return {
      episode,
      tasks,
      latestMetrics,
      totalViews: viewsOf(latestMetrics),
    };
  }

  private followers(): PublishFollowerView[] {
    const rows = this.repo.followers({ days: 400 });
    const byPlatform = new Map<
      string,
      { latest: (typeof rows)[number]; week: Map<string, number | null> }
    >();
    for (const row of rows) {
      const entry = byPlatform.get(row.platform) ?? {
        latest: row,
        week: new Map<string, number | null>(),
      };
      entry.latest = row;
      entry.week.set(row.day, row.total);
      byPlatform.set(row.platform, entry);
    }
    return [...byPlatform.entries()].map(([platform, entry]) => {
      const days = [...entry.week.entries()].sort(([a], [b]) =>
        a < b ? 1 : -1,
      );
      const current = days[0]?.[1] ?? null;
      const weekAgo = days.find(([day]) => {
        const diff =
          (Date.parse(entry.latest.day) - Date.parse(day)) / 86_400_000;
        return diff >= 7;
      })?.[1];
      return {
        platform,
        total: entry.latest.total,
        day: entry.latest.day,
        gain7d:
          current != null && weekAgo != null ? current - weekAgo : null,
      };
    });
  }
}
