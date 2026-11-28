import type {
  PublishEpisode,
  PublishRepository,
} from "@maitian/db";
import type { PublishConfigService } from "./config.js";

const DAY = 864e5;
const PLATFORMS = [
  "bilibili",
  "douyin",
  "xhs",
  "channels",
  "youtube",
  "x",
  "instagram",
  "threads",
  "zsz",
];

const bj = (time: number) =>
  new Date(time + 8 * 3600e3).toISOString();
const dayOf = (time: number) => bj(time).slice(0, 10);
const pubAt = (episode: PublishEpisode) =>
  Date.parse(episode.schedule ?? episode.createdAt);

function inter(metric: {
  likes: number;
  comments: number;
  favorites: number;
  shares: number;
}): number {
  return (
    metric.likes + metric.comments + metric.favorites + metric.shares
  );
}

export interface PublishReviewSnapshotRow {
  p: string;
  m: {
    views: number;
    likes: number;
    comments: number;
    favorites: number;
    shares: number;
  };
}

export interface PublishReviewResult {
  ep: {
    id: string;
    episode: number | null;
    name: string;
    nick: string;
  };
  ageDays: number;
  cur: {
    t: number;
    rows: PublishReviewSnapshotRow[];
    views: number;
    ints: number;
  };
  prev:
    | {
        id: string;
        nick: string;
        t: number;
        rows: PublishReviewSnapshotRow[];
        views: number;
        ints: number;
      }
    | null;
  fans: { out: Record<string, number>; sum: number };
  conv: { reg: number | null; vip: number | null; orders: number | null; revenue: number | null } | null;
  site: { reg: number | null; vip: number | null; orders: number | null; revenue: number | null; refund: number | null } | null;
}

export class PublishReviewService {
  constructor(
    private readonly repo: PublishRepository,
    private readonly config: PublishConfigService,
  ) {}

  review(
    episode: PublishEpisode,
    ageDays: number,
    options: { campaign?: string; nickOf: (episode: PublishEpisode) => string },
  ): PublishReviewResult {
    const settings = this.config.get();
    const site = settings.site;
    const salesOnly = Boolean(site?.salesOnly);
    const platforms = PLATFORMS.filter(
      (platform) => platform !== "zsz" || !salesOnly,
    );
    const t0 = pubAt(episode);

    const at = (episodeId: string, platform: string, time: number) => {
      const sample = this.repo.sampleAt(
        episodeId,
        platform,
        new Date(time).toISOString().slice(0, 16),
      );
      const metric = this.repo.metricAt(
        episodeId,
        platform,
        dayOf(time),
      );
      const row =
        sample && (!metric || sample.ts.slice(0, 10) >= metric.day)
          ? sample
          : metric;
      if (!row) return null;
      return {
        views: row.views ?? 0,
        likes: row.likes ?? 0,
        comments: row.comments ?? 0,
        favorites: row.favorites ?? 0,
        shares: row.shares ?? 0,
      };
    };

    const snapshot = (target: PublishEpisode, age: number) => {
      const t = Math.min(Date.now(), pubAt(target) + age * DAY);
      const rows: PublishReviewSnapshotRow[] = platforms
        .map((platform) => ({ p: platform, m: at(target.id, platform, t) }))
        .filter(
          (row): row is PublishReviewSnapshotRow => row.m != null,
        );
      return {
        t,
        rows,
        views: rows.reduce((total, row) => total + row.m.views, 0),
        ints: rows.reduce((total, row) => total + inter(row.m), 0),
      };
    };

    const hasDataBy = (episodeId: string, time: number) =>
      platforms.some((platform) =>
        Boolean(this.repo.metricAt(episodeId, platform, dayOf(time))),
      );

    const current = snapshot(episode, ageDays);
    const previous = this.repo
      .episodes()
      .filter(
        (candidate) =>
          candidate.id !== episode.id &&
          pubAt(candidate) < pubAt(episode) &&
          hasDataBy(candidate.id, pubAt(candidate) + ageDays * DAY),
      )
      .sort((a, b) => pubAt(b) - pubAt(a))[0];
    const previousSnapshot = previous
      ? snapshot(previous, ageDays)
      : null;

    const fans = { out: {} as Record<string, number>, sum: 0 };
    for (const platform of platforms) {
      if (platform === "zsz") continue;
      const from = this.repo.followerAt(platform, dayOf(t0));
      const to = this.repo.followerAt(platform, dayOf(current.t));
      if (from?.total != null && to?.total != null) {
        const gain = to.total - from.total;
        fans.out[platform] = gain;
        fans.sum += gain;
      }
    }

    const campaign = options.campaign ?? "";
    const conv =
      site && !salesOnly && campaign
        ? this.repo.siteCampaign(campaign)
        : null;
    const siteSum = site
      ? this.repo.siteSum(dayOf(t0), dayOf(current.t), false)
      : null;

    return {
      ep: {
        id: episode.id,
        episode: episode.episode,
        name: episode.name,
        nick: options.nickOf(episode),
      },
      ageDays,
      cur: current,
      prev: previous
        ? {
            id: previous.id,
            nick: options.nickOf(previous),
            ...previousSnapshot!,
          }
        : null,
      fans,
      conv,
      site: siteSum,
    };
  }
}
