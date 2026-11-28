import type { LegacyPublishBoard, LegacyPublishEpisode, LegacyPublishTask } from "../api";

export const PL_ALL = [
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
];

export const FANP_ALL = [
  "bilibili",
  "douyin",
  "xhs",
  "channels",
  "wechat",
  "youtube",
  "x",
  "instagram",
  "threads",
];

export const PN_BASE: Record<string, string> = {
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

export const FAN_WORD: Record<string, string> = {
  youtube: "订阅",
  zsz: "注册用户",
  channels: "关注者",
  wechat: "关注者",
};

export interface BoardMetricRow {
  day: string;
  episodeId: string;
  platform: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites: number | null;
  shares: number | null;
}

export interface BoardModel {
  data: LegacyPublishBoard;
  PL: string[];
  FANP: string[];
  PN: Record<string, string>;
  F: Record<string, Record<string, number>>;
  episodes: LegacyPublishEpisode[];
  slides: LegacyPublishEpisode[];
  cur: LegacyPublishEpisode | null;
  prev: LegacyPublishEpisode | null;
  pageCur: LegacyPublishEpisode | null;
  pagePrev: LegacyPublishEpisode | null;
  ref: LegacyPublishEpisode | null;
  login: [string, string];
  fansTotal: number;
  g1: number[];
  g7: number[];
  g30: number[];
  cover7: string[];
  noHist: string[];
  marks: Record<string, string>;
  fanRows: Array<{ p: string; raw: number | null }>;
  fSum: number;
  l7: LegacyPublishBoard["site"]["days"];
  epDays: (episodeId: string) => Record<string, Record<string, BoardMetricRow>>;
  now: number;
}

export const dayStr = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const pad = (value: number): string => String(value).padStart(2, "0");

export function daysBack(n: number): string[] {
  return Array.from({ length: n }, (_, i) =>
    dayStr(new Date(Date.now() - (n - 1 - i) * 864e5)),
  );
}

export function epAt(episode: LegacyPublishEpisode): number {
  const raw = episode.publishAt || episode.schedule || episode.createdAt;
  if (!raw) return NaN;
  const value = String(raw);
  const time = value.includes("T")
    ? Date.parse(value)
    : Date.parse(
        value.replace(" ", "T") +
          (value.length <= 16 ? ":00+08:00" : ""),
      );
  return Number.isFinite(time)
    ? time
    : Date.parse(episode.createdAt || "");
}

export function utcMs(value: string): number {
  const text = String(value || "").replace(" ", "T");
  return Date.parse(
    /[zZ]$|[+-]\d\d:?\d\d$/.test(text) ? text : text + "Z",
  );
}

export function taskOf(
  episode: LegacyPublishEpisode | null | undefined,
  platform: string,
): LegacyPublishTask | null {
  return episode?.tasks.find((task) => task.platform === platform) ?? null;
}

export function metricOf(
  episode: LegacyPublishEpisode | null | undefined,
  platform: string,
): LegacyPublishTask["m"] {
  return taskOf(episode, platform)?.m ?? null;
}

export function inter(metric: LegacyPublishTask["m"]): number {
  return metric
    ? (metric.likes ?? 0) +
        (metric.comments ?? 0) +
        (metric.favorites ?? 0) +
        (metric.shares ?? 0)
    : 0;
}

function loginLight(
  platforms: LegacyPublishBoard["health"]["platforms"],
): [string, string] {
  const rows = platforms.filter((platform) => !platform.disabled);
  const bad = rows.filter(
    (platform) => platform.state && platform.state !== "ok",
  ).length;
  const none =
    !rows.length || rows.every((platform) => !platform.state);
  if (bad) return ["bad", `平台登录 ${bad} 家掉线`];
  if (none) return ["warn", "平台登录 还没检"];
  return ["ok", "平台登录 正常"];
}

export function buildBoard(
  data: LegacyPublishBoard,
  selectedId: string | null,
  pageId: string | null = null,
): BoardModel {
  const off = new Set(
    data.health.platforms
      .filter((platform) => platform.disabled)
      .map((platform) => platform.id),
  );
  if (!data.health.platforms.some((platform) => platform.id === "wechat"))
    off.add("wechat");
  const PL = PL_ALL.filter(
    (platform) =>
      !off.has(platform) &&
      ((data.siteOn && !data.siteSalesOnly) || platform !== "zsz"),
  );
  const FANP = FANP_ALL.filter((platform) => !off.has(platform));
  const PN = { ...PN_BASE };
  if (data.siteOn && data.siteName) PN.zsz = data.siteName;

  const F: Record<string, Record<string, number>> = {};
  for (const row of data.followers) {
    if (row.total == null) continue;
    (F[row.platform] ??= {})[row.day] = row.total;
  }

  const byEpisode = new Map<string, Record<string, Record<string, BoardMetricRow>>>();
  for (const row of data.metrics) {
    let byDay = byEpisode.get(row.episode_id);
    if (!byDay) {
      byDay = {};
      byEpisode.set(row.episode_id, byDay);
    }
    (byDay[row.day] ??= {})[row.platform] = {
      day: row.day,
      episodeId: row.episode_id,
      platform: row.platform,
      views: row.views,
      likes: row.likes,
      comments: row.comments,
      favorites: row.favorites,
      shares: row.shares,
    };
  }

  const now = Date.now();
  const open = (episode: LegacyPublishEpisode) =>
    episode.tasks.some(
      (item) => item.state !== "published" && item.state !== "skipped",
    );
  const slides = data.episodes
    .filter(
      (episode) =>
        open(episode) ||
        (epAt(episode) <= now && now - epAt(episode) < 48 * 3600e3),
    )
    .sort((a, b) => epAt(a) - epAt(b));
  if (!slides.length && data.episodes[0]) slides.push(data.episodes[0]);
  const live = slides.filter((episode) => epAt(episode) <= now);
  const fallback =
    live.length > 0 ? live[live.length - 1] : (slides[0] ?? null);
  const cur =
    (selectedId
      ? slides.find((episode) => episode.id === selectedId)
      : null) ??
    fallback ??
    data.episodes[0] ??
    null;

  const ref = data.episodes.find((episode) => episode.views > 50) ?? null;
  const prevOf = (episode: LegacyPublishEpisode | null) =>
    episode
      ? data.episodes
          .filter(
            (candidate) =>
              candidate !== episode &&
              candidate.views > 50 &&
              epAt(candidate) < epAt(episode),
          )
          .sort((a, b) => epAt(b) - epAt(a))[0] ??
        data.episodes.find(
          (candidate) => candidate !== episode && candidate.views > 50,
        ) ??
        null
      : null;
  const prev = prevOf(cur);
  const pageCur =
    (pageId
      ? slides.find((episode) => episode.id === pageId) ??
        data.episodes.find((episode) => episode.id === pageId)
      : null) ??
    fallback ??
    data.episodes[0] ??
    null;
  const pagePrev = prevOf(pageCur);
  const login = loginLight(data.health.platforms);
  const fansTotal = FANP.reduce(
    (total, platform) => total + (latest(F, platform) ?? 0),
    0,
  );
  const g1 = FANP.map((platform) => gainN(F, platform, 1)).filter(
    (value): value is number => value != null,
  );
  const g7 = FANP.map((platform) => gainN(F, platform, 7)).filter(
    (value): value is number => value != null,
  );
  const g30 = FANP.map((platform) => gainN(F, platform, 30)).filter(
    (value): value is number => value != null,
  );
  const cover7 = FANP.filter(
    (platform) => gainN(F, platform, 7) != null,
  );
  const noHist = FANP.filter(
    (platform) => gainN(F, platform, 1) == null,
  );
  const marks = Object.fromEntries(
    data.episodes
      .filter((episode) => episode.schedule)
      .map((episode) => [
        episode.schedule!.slice(0, 10),
        episode.nick,
      ]),
  );
  const fanRows = FANP.map((platform) => ({
    p: platform,
    raw: latest(F, platform),
  })).sort((a, b) => (b.raw ?? -1) - (a.raw ?? -1));
  const fSum = fanRows.reduce((total, row) => total + (row.raw ?? 0), 0);
  const l7 = data.site.days.slice(-7);

  return {
    data,
    PL,
    FANP,
    PN,
    F,
    episodes: data.episodes,
    slides,
    cur,
    prev,
    pageCur,
    pagePrev,
    ref,
    login,
    fansTotal,
    g1,
    g7,
    g30,
    cover7,
    noHist,
    marks,
    fanRows,
    fSum,
    l7,
    epDays: (episodeId) => byEpisode.get(episodeId) ?? {},
    now,
  };
}

export function latest(
  F: Record<string, Record<string, number>>,
  platform: string,
): number | null {
  const days = Object.keys(F[platform] ?? {}).sort();
  return days.length ? F[platform]![days[days.length - 1]!]! : null;
}

export function gainN(
  F: Record<string, Record<string, number>>,
  platform: string,
  n: number,
): number | null {
  const today = dayStr(new Date());
  const before = dayStr(new Date(Date.now() - n * 864e5));
  return F[platform] && F[platform]![today] != null && F[platform]![before] != null
    ? F[platform]![today]! - F[platform]![before]!
    : null;
}

export function netOn(
  F: Record<string, Record<string, number>>,
  platform: string,
  day: string,
): number | null {
  const previous = dayStr(
    new Date(new Date(day + "T12:00").getTime() - 864e5),
  );
  return F[platform] &&
    F[platform]![day] != null &&
    F[platform]![previous] != null
    ? F[platform]![day]! - F[platform]![previous]!
    : null;
}

export function daySum(
  model: BoardModel,
  row: Record<string, BoardMetricRow> | null | undefined,
  key: "views" | "likes" | "comments" | "favorites" | "shares",
): number {
  return model.PL.reduce(
    (total, platform) => total + (row?.[platform]?.[key] ?? 0),
    0,
  );
}

export function dayInter(
  model: BoardModel,
  row: Record<string, BoardMetricRow> | null | undefined,
): number {
  return model.PL.reduce((total, platform) => {
    const metric = row?.[platform];
    if (!metric) return total;
    return (
      total +
      (metric.likes ?? 0) +
      (metric.comments ?? 0) +
      (metric.favorites ?? 0) +
      (metric.shares ?? 0)
    );
  }, 0);
}

export function lastDays(
  model: BoardModel,
  days: Record<string, Record<string, BoardMetricRow>>,
): string[] {
  const recent = daysBack(3);
  return Object.keys(days)
    .filter((day) => recent.includes(day))
    .sort();
}

export function rateOf(
  model: BoardModel,
  row: Record<string, BoardMetricRow>,
): number {
  const views = daySum(model, row, "views");
  return views ? dayInter(model, row) / views : 0;
}

export function gainOf(
  model: BoardModel,
  episodeId: string,
  value: (row: Record<string, BoardMetricRow>) => number,
): { one: true; d: 0 } | { one?: false; d: number; n: number } | null {
  const days = model.epDays(episodeId);
  const list = lastDays(model, days);
  if (!list.length) return null;
  if (list.length < 2) return { one: true, d: 0 };
  return {
    n: list.length - 1,
    d:
      value(days[list[list.length - 1]!]!) -
      value(days[list[0]!]!),
  };
}

export function gain3P(
  model: BoardModel,
  episodeId: string,
  platform: string,
): number | null {
  const days = model.epDays(episodeId);
  const list = lastDays(model, days);
  if (list.length < 2) return null;
  const value = (day: string) =>
    days[day]?.[platform]?.views ?? 0;
  return (
    value(list[list.length - 1]!) - value(list[0]!)
  );
}

export function cumPts(
  model: BoardModel,
  episodeId: string,
  t0: number,
): Array<{ h: number; v: number }> {
  if (!Number.isFinite(t0)) return [];
  const rows = model.data.samples.filter(
    (row) =>
      row.episode_id === episodeId &&
      model.PL.includes(row.platform),
  );
  if (!rows.length) return [];
  const times = [...new Set(rows.map((row) => row.ts))].sort();
  const last: Record<string, number> = {};
  const output: Array<{ h: number; v: number }> = [];
  for (const time of times) {
    for (const row of rows)
      if (row.ts === time) last[row.platform] = row.views ?? 0;
    output.push({
      h: Math.max(0, (utcMs(time) - t0) / 3600e3),
      v: Object.values(last).reduce((a, b) => a + b, 0),
    });
  }
  return output;
}

export function niceMax(value: number): number {
  const power = Math.pow(
    10,
    Math.floor(Math.log10(Math.max(value, 1))),
  );
  const multiple = value / power;
  return (
    (multiple <= 1
      ? 1
      : multiple <= 1.5
        ? 1.5
        : multiple <= 2
          ? 2
          : multiple <= 3
            ? 3
            : multiple <= 4
              ? 4
              : multiple <= 5
                ? 5
                : multiple <= 7.5
                  ? 7.5
                  : 10) * power
  );
}

export function sparkPoints(
  F: Record<string, Record<string, number>>,
  platform: string,
): Array<{ day: string; value: number }> {
  const days = daysBack(30).filter(
    (day) => F[platform]?.[day] != null,
  );
  return days.map((day) => ({ day, value: F[platform]![day]! }));
}
