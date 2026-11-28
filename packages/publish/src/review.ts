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

const fmt = (value: number | null | undefined) =>
  value == null ? "–" : Math.round(value).toLocaleString("en-US");
const pct = (a: number, b: number, digits = 1) =>
  b ? `${((a / b) * 100).toFixed(digits)}%` : "–";
const money = (value: number | null | undefined) =>
  value == null
    ? "–"
    : value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
const shortName = (name: string) =>
  name.split(/[·|]/)[0]?.trim() ?? name;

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
    const salesOnly = Boolean(
      site?.salesOnly || site?.provider === "xiaoe",
    );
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

    const campaign = options.campaign ?? this.campaignOf(episode);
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

  private metricAt(
    episodeId: string,
    platform: string,
    time: number,
  ) {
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
  }

  private campaignOf(episode: PublishEpisode): string {
    const project = this.repo.getSnapshot(episode.id)?.project ?? {};
    const match = JSON.stringify(project.platforms ?? {}).match(
      /utm_campaign=([\w-]+)/,
    );
    return match?.[1] ?? "";
  }

  private nickOf(episode: PublishEpisode): string {
    const project = this.repo.getSnapshot(episode.id)?.project;
    return String(project?.nick ?? shortName(episode.name));
  }

  reviewText(result: PublishReviewResult): string {
    const { ep, ageDays, cur, prev, fans, conv, site } = result;
    const lines = [
      `📈 第 ${ep.episode ?? "?"} 期发布 ${ageDays} 天复盘｜${ep.nick}`,
    ];
    lines.push(
      `全平台播放 ${fmt(cur.views)}，互动 ${fmt(
        cur.ints,
      )}，互动率 ${pct(cur.ints, cur.views)}`,
    );
    if (prev && prev.views) {
      const ratio = cur.views / prev.views;
      lines.push(
        `同龄对比：上一期「${prev.nick}」第 ${ageDays} 天是 ${fmt(
          prev.views,
        )}，这一期是它的 ${
          ratio >= 1
            ? `${ratio.toFixed(1)} 倍`
            : pct(cur.views, prev.views, 0)
        }`,
      );
    }
    lines.push("");
    const sorted = [...cur.rows].sort(
      (a, b) => b.m.views - a.m.views,
    );
    for (const { p, m } of sorted) {
      const previous = prev?.rows.find((row) => row.p === p);
      const compare =
        previous && previous.m.views
          ? `，上一期同龄 ${fmt(previous.m.views)}`
          : "";
      lines.push(
        `${NAMES[p] ?? p}：播放 ${fmt(m.views)}（占 ${pct(
          m.views,
          cur.views,
          0,
        )}）${
          p === "zsz" || !inter(m)
            ? ""
            : `｜互动率 ${pct(inter(m), m.views)}`
        }${compare}`,
      );
    }
    const best = sorted[0];
    const bestRate = [...cur.rows]
      .filter((row) => row.m.views >= 100)
      .sort(
        (a, b) => inter(b.m) / b.m.views - inter(a.m) / a.m.views,
      )[0];
    lines.push("");
    if (best)
      lines.push(
        `结论：播放主要来自 ${NAMES[best.p] ?? best.p}${
          bestRate && bestRate.p !== best.p
            ? `，互动最好的是 ${NAMES[bestRate.p] ?? bestRate.p}（${pct(
                inter(bestRate.m),
                bestRate.m.views,
              )}）`
            : ""
        }。`,
      );
    if (Object.keys(fans.out).length)
      lines.push(
        `发布后各平台涨粉 ${fans.sum >= 0 ? "+" : ""}${fmt(
          fans.sum,
        )}（${Object.entries(fans.out)
          .sort((a, b) => b[1] - a[1])
          .map(
            ([platform, value]) =>
              `${NAMES[platform] ?? platform} ${
                value >= 0 ? "+" : ""
              }${fmt(value)}`,
          )
          .join("、")}）`,
      );
    const settings = this.config.get();
    const salesOnly = Boolean(
      settings.site?.salesOnly ||
        settings.site?.provider === "xiaoe",
    );
    const siteName = String(settings.site?.name ?? "知识站");
    if (salesOnly && site && site.orders != null)
      lines.push(
        `${siteName}同期：订单 ${fmt(site.orders)}｜支付 ¥${money(
          site.revenue,
        )}｜退款 ¥${money(site.refund)}`,
      );
    else if (!salesOnly && conv)
      lines.push(
        `转化（按期归因）：注册 ${fmt(conv.reg)}｜会员 ${fmt(
          conv.vip,
        )}｜订单 ${fmt(conv.orders)}｜收入 ¥${fmt(conv.revenue)}`,
      );
    else if (
      !salesOnly &&
      site &&
      site.reg != null
    )
      lines.push(
        `${siteName}同期：新注册 ${fmt(site.reg)}｜新会员 ${fmt(
          site.vip,
        )}｜收入 ¥${fmt(site.revenue)}（站点还没按期记录来源，这是同期总数）`,
      );
    return lines.join("\n");
  }

  weekly(now = Date.now()): { key: string; text: string } {
    const settings = this.config.get();
    const salesOnly = Boolean(
      settings.site?.salesOnly ||
        settings.site?.provider === "xiaoe",
    );
    const platforms = PLATFORMS.filter(
      (platform) => platform !== "zsz" || !salesOnly,
    );
    const date = new Date(now + 8 * 3600e3);
    const weekday = (date.getUTCDay() + 6) % 7;
    const thisMonday =
      Date.parse(
        `${date.toISOString().slice(0, 10)}T00:00:00+08:00`,
      ) -
      weekday * DAY;
    const from = thisMonday - 7 * DAY;
    const to = thisMonday - 1;
    const previousFrom = from - 7 * DAY;
    const previousTo = from - 1;
    const gain = (start: number, end: number) => {
      let sum = 0;
      const per: Record<string, number> = {};
      const byEpisode: Array<{
        episode: PublishEpisode;
        views: number;
      }> = [];
      for (const episode of this.repo.episodes()) {
        let episodeSum = 0;
        for (const platform of platforms) {
          const current = this.metricAt(
            episode.id,
            platform,
            end,
          );
          const previous = this.metricAt(
            episode.id,
            platform,
            start,
          );
          if (current) {
            const delta =
              current.views - (previous ? previous.views : 0);
            per[platform] = (per[platform] ?? 0) + delta;
            episodeSum += delta;
          }
        }
        sum += episodeSum;
        if (episodeSum > 0)
          byEpisode.push({ episode, views: episodeSum });
      }
      return {
        sum,
        per,
        byEpisode: byEpisode.sort((a, b) => b.views - a.views),
      };
    };
    const fansGain = (start: number, end: number) => {
      const out: Record<string, number> = {};
      let sum = 0;
      for (const platform of platforms) {
        if (platform === "zsz") continue;
        const fromFollower = this.repo.followerAt(
          platform,
          dayOf(start),
        );
        const toFollower = this.repo.followerAt(
          platform,
          dayOf(end),
        );
        if (
          fromFollower?.total != null &&
          toFollower?.total != null
        ) {
          const delta = toFollower.total - fromFollower.total;
          out[platform] = delta;
          sum += delta;
        }
      }
      return { out, sum };
    };
    const current = gain(from, to);
    const previous = gain(previousFrom, previousTo);
    const episodes = this.repo
      .episodes()
      .filter((episode) => {
        const published = pubAt(episode);
        return published >= from && published <= to;
      })
      .sort((a, b) => pubAt(a) - pubAt(b));
    const fans = fansGain(from, to);
    const fansPrevious = fansGain(previousFrom, previousTo);
    const site = settings.site
      ? this.repo.siteSum(dayOf(from), dayOf(to), salesOnly)
      : null;
    const sitePrevious = settings.site
      ? this.repo.siteSum(
          dayOf(previousFrom),
          dayOf(previousTo),
          salesOnly,
        )
      : null;
    const versus = (value: number, base: number | null | undefined) =>
      base
        ? `（上周 ${fmt(base)}，${
            value >= base ? "+" : ""
          }${pct(value - base, base, 0)}）`
        : "";
    const lines = [
      `🗓 麦田周报｜${dayOf(from).slice(5)} ～ ${dayOf(
        to,
      ).slice(5)}`,
    ];
    lines.push(
      `发了 ${episodes.length} 期${
        episodes.length
          ? `：${episodes
              .map((episode) => `「${this.nickOf(episode)}」`)
              .join("、")}`
          : ""
      }`,
    );
    const hasMetrics = this.repo.hasMetricsBetween(
      dayOf(from),
      dayOf(to),
    );
    lines.push(
      hasMetrics
        ? `全平台新增播放 ${fmt(current.sum)}${versus(
            current.sum,
            previous.sum,
          )}`
        : "这一周麦田还没有流量数据（从接入麦田那天起才有）",
    );
    lines.push(
      `各平台涨粉 ${fans.sum >= 0 ? "+" : ""}${fmt(
        fans.sum,
      )}${versus(fans.sum, fansPrevious.sum)}`,
    );
    const siteName = String(settings.site?.name ?? "知识站");
    if (salesOnly && site && site.orders != null)
      lines.push(
        `${siteName}：订单 ${fmt(site.orders)}｜支付 ¥${money(
          site.revenue,
        )}｜退款 ¥${money(site.refund)}`,
      );
    else if (!salesOnly && site && site.reg != null)
      lines.push(
        `${siteName}：新注册 ${fmt(site.reg)}${versus(
          site.reg,
          sitePrevious?.reg,
        )}｜新会员 ${fmt(site.vip)}｜收入 ¥${fmt(site.revenue)}`,
      );
    lines.push("");
    for (const [platform, views] of Object.entries(
      current.per,
    ).sort((a, b) => b[1] - a[1]))
      lines.push(
        `${NAMES[platform] ?? platform}：新增播放 ${fmt(views)}${
          fans.out[platform] != null
            ? `｜涨粉 ${
                fans.out[platform]! >= 0 ? "+" : ""
              }${fmt(fans.out[platform]!)}`
            : ""
        }`,
      );
    if (current.byEpisode[0])
      lines.push(
        "",
        `这周最能打：「${this.nickOf(
          current.byEpisode[0].episode,
        )}」新增 ${fmt(current.byEpisode[0].views)} 播放`,
      );
    return { key: dayOf(from), text: lines.join("\n") };
  }

  due(done: (key: string) => boolean): string[] {
    const output: string[] = [];
    for (const episode of this.repo.episodes()) {
      const t0 = pubAt(episode);
      if (!t0 || t0 > Date.now()) continue;
      if (
        !this.repo
          .getTasks(episode.id)
          .some((task) => task.state === "published")
      )
        continue;
      for (const age of [1, 3, 7]) {
        if (
          Date.now() >= t0 + age * DAY &&
          Date.now() < t0 + (age + 2) * DAY &&
          done(`review:${episode.id}:${age}`)
        )
          output.push(
            this.reviewText(
              this.review(episode, age, {
                nickOf: (target) => this.nickOf(target),
              }),
            ),
          );
      }
    }
    const date = new Date(Date.now() + 8 * 3600e3);
    if (date.getUTCDay() === 1) {
      const weekly = this.weekly();
      if (done(`weekly:${weekly.key}`))
        output.push(weekly.text);
    }
    return output;
  }
}
