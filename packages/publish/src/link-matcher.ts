import type { PublishRepository } from "@maitian/db";

export interface AccountVideoCandidate {
  id?: string;
  title: string;
  url: string;
  publishedAt?: string | null;
}

export interface AutoMatchedTaskLink {
  episodeId: string;
  episodeName: string;
  platform: string;
  url: string;
  videoTitle: string;
  matchedTitle: string;
  score: number;
  deltaHours: number | null;
}

export interface AutoMatchOptions {
  /** Max days AFTER episode created/scheduled time (default 14). */
  maxAfterDays?: number;
  /** Max days BEFORE episode created/scheduled time (default 3). */
  maxBeforeDays?: number;
  now?: string;
}

const PLATFORM_ALIAS: Record<string, string> = {
  xiaohongshu: "xhs",
  wechat_video: "channels",
  weixin_video: "channels",
  twitter: "x",
};

const AUTO_DATE_TITLE_RE = /^\d{4}-\d{2}-\d{2}\s*#\d+$/;

export function normalizeAccountPlatform(raw: string): string {
  const base = (raw || "").trim().toLowerCase().split("@")[0] ?? "";
  return PLATFORM_ALIAS[base] ?? base;
}

export function normalizeMatchTitle(raw: string): string {
  if (!raw) return "";
  const halfWidth = raw.replace(/[\uff01-\uff5e]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
  const stripped = halfWidth
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/#[^\s#]+/g, " ")
    .replace(/\[[^\]]{1,12}\]/g, " ")
    .toLowerCase();
  const kept = stripped.match(/[\p{L}\p{N}]/gu);
  return kept ? kept.join("") : "";
}

function bigrams(str: string): Map<string, number> {
  const map = new Map<string, number>();
  const chars = Array.from(str);
  for (let i = 0; i < chars.length - 1; i += 1) {
    const bg = `${chars[i]}${chars[i + 1]}`;
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

export function computeTitleSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeMatchTitle(aRaw);
  const b = normalizeMatchTitle(bRaw);
  if (a.length < 2 || b.length < 2) return 0;
  if (a === b) return 1;

  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length >= 4 && longer.includes(shorter)) {
    const ratio = shorter.length / longer.length;
    if (ratio >= 0.45 || shorter.length >= 8) {
      return Math.min(0.96, Math.max(0.84, 0.72 + ratio * 0.28));
    }
  }

  const ba = bigrams(a);
  const bb = bigrams(b);
  let totalA = 0;
  let totalB = 0;
  let overlap = 0;
  for (const [bg, count] of ba) {
    totalA += count;
    const other = bb.get(bg);
    if (other) overlap += Math.min(count, other);
  }
  for (const count of bb.values()) totalB += count;
  if (!totalA || !totalB) return 0;
  return (2 * overlap) / (totalA + totalB);
}

function parseIsoMs(raw: string | null | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const ms = Date.parse(raw.includes("T") ? raw : raw.replace(" ", "T"));
  return Number.isFinite(ms) ? ms : null;
}

function extractTaskTitles(
  episodeName: string,
  snapshotProject: Record<string, unknown> | null,
  platform: string,
): string[] {
  const out: string[] = [];
  const push = (val: unknown) => {
    if (typeof val !== "string") return;
    const trimmed = val.trim();
    if (!trimmed || AUTO_DATE_TITLE_RE.test(trimmed)) return;
    if (!out.includes(trimmed)) out.push(trimmed);
  };
  const platforms =
    snapshotProject?.platforms &&
    typeof snapshotProject.platforms === "object" &&
    !Array.isArray(snapshotProject.platforms)
      ? (snapshotProject.platforms as Record<string, Record<string, unknown>>)
      : null;
  const platObj = platforms?.[platform];
  if (platObj) {
    push(platObj.title);
    push(platObj.shortTitle);
    // For title-less platforms (X/IG/Threads) or Douyin descriptions, allow matching against first line.
    const bodyText = platObj.body ?? platObj.text ?? platObj.caption ?? platObj.desc;
    if (typeof bodyText === "string" && bodyText.trim()) {
      const firstLine = bodyText.trim().split(/\r?\n/)[0]?.trim() ?? "";
      if (firstLine.length >= 4 && firstLine.length <= 120) push(firstLine);
    }
  }
  push(episodeName);
  return out;
}

/**
 * Matches fetched own-account published videos against publish_tasks that do not yet have a URL.
 * Requires both strong normalized title similarity AND nearby publish timestamp.
 * Automatically fills task.url / task.publishedAt and marks planned/scheduled/awaiting_user/filled tasks as published.
 */
export function autoMatchAccountVideoLinks(
  repo: PublishRepository,
  batches: Array<{ platform: string; videos: AccountVideoCandidate[] }>,
  options: AutoMatchOptions = {},
): AutoMatchedTaskLink[] {
  const maxAfterMs = (options.maxAfterDays ?? 14) * 86_400_000;
  const maxBeforeMs = (options.maxBeforeDays ?? 3) * 86_400_000;
  const closeWindowMs = 72 * 3_600_000;
  const now = options.now ?? new Date().toISOString();

  const videosByPlatform = new Map<string, AccountVideoCandidate[]>();
  for (const batch of batches) {
    const plat = normalizeAccountPlatform(batch.platform);
    if (!plat) continue;
    const list = videosByPlatform.get(plat) ?? [];
    for (const video of batch.videos) {
      if (!video?.url || !/^https?:\/\//i.test(video.url) || !video.title?.trim()) {
        continue;
      }
      list.push(video);
    }
    if (list.length) videosByPlatform.set(plat, list);
  }
  if (!videosByPlatform.size) return [];

  const episodes = repo.episodes();
  const alreadyLinkedUrls = new Set<string>();
  const snapshotCache = new Map<string, Record<string, unknown> | null>();

  interface PendingTask {
    episodeId: string;
    episodeName: string;
    platform: string;
    state: string;
    refMs: number | null;
    titles: string[];
  }
  const pending: PendingTask[] = [];

  for (const ep of episodes) {
    const tasks = repo.getTasks(ep.id);
    for (const task of tasks) {
      if (task.url && /^https?:\/\//i.test(task.url.trim())) {
        alreadyLinkedUrls.add(task.url.trim());
        continue;
      }
      if (task.state === "skipped") continue;
      const plat = normalizeAccountPlatform(task.platform);
      if (!videosByPlatform.has(plat)) continue;
      if (!snapshotCache.has(ep.id)) {
        const snap = repo.getSnapshot(ep.id)?.project;
        snapshotCache.set(
          ep.id,
          snap && typeof snap === "object" && !Array.isArray(snap)
            ? (snap as Record<string, unknown>)
            : null,
        );
      }
      const titles = extractTaskTitles(ep.name, snapshotCache.get(ep.id) ?? null, plat);
      if (!titles.length) continue;
      const refMs =
        parseIsoMs(task.publishedAt) ??
        parseIsoMs(ep.schedule) ??
        parseIsoMs(ep.createdAt);
      pending.push({
        episodeId: ep.id,
        episodeName: ep.name,
        platform: task.platform,
        state: task.state,
        refMs,
        titles,
      });
    }
  }
  if (!pending.length) return [];

  interface ScoredCandidate {
    task: PendingTask;
    video: AccountVideoCandidate;
    matchedTitle: string;
    score: number;
    deltaHours: number | null;
    rank: number;
  }
  const scored: ScoredCandidate[] = [];

  for (const task of pending) {
    const plat = normalizeAccountPlatform(task.platform);
    const videos = videosByPlatform.get(plat) ?? [];
    for (const video of videos) {
      const url = video.url.trim();
      if (alreadyLinkedUrls.has(url)) continue;

      const vidMs = parseIsoMs(video.publishedAt);
      let deltaHours: number | null = null;
      let isClose = false;
      if (vidMs !== null && task.refMs !== null) {
        const diffMs = vidMs - task.refMs;
        if (diffMs < -maxBeforeMs || diffMs > maxAfterMs) continue;
        deltaHours = Math.round((diffMs / 3_600_000) * 10) / 10;
        isClose = Math.abs(diffMs) <= closeWindowMs;
      }

      let bestScore = 0;
      let bestTitle = "";
      for (const candidateTitle of task.titles) {
        const s = computeTitleSimilarity(candidateTitle, video.title);
        if (s > bestScore) {
          bestScore = s;
          bestTitle = candidateTitle;
        }
      }
      const threshold = isClose ? 0.72 : 0.8;
      if (bestScore < threshold) continue;

      // Prefer higher title similarity, then closer publish time.
      const timeBonus =
        deltaHours === null ? 0 : Math.max(0, 1 - Math.abs(deltaHours) / (14 * 24)) * 0.08;
      scored.push({
        task,
        video,
        matchedTitle: bestTitle,
        score: Math.round(bestScore * 1000) / 1000,
        deltaHours,
        rank: bestScore + timeBonus,
      });
    }
  }

  scored.sort((a, b) => b.rank - a.rank);

  const usedTasks = new Set<string>();
  const usedUrls = new Set<string>();
  const matched: AutoMatchedTaskLink[] = [];

  for (const item of scored) {
    const taskKey = `${item.task.episodeId}\0${item.task.platform}`;
    const url = item.video.url.trim();
    if (usedTasks.has(taskKey) || usedUrls.has(url)) continue;
    usedTasks.add(taskKey);
    usedUrls.add(url);

    const pctText = `${Math.round(item.score * 100)}%`;
    const timeText =
      item.deltaHours === null
        ? ""
        : `，时间差 ${Math.abs(item.deltaHours) < 1 ? "<1小时" : `${Math.abs(item.deltaHours).toFixed(0)}小时`}`;
    const detail = `已从账号作品自动匹配链接（标题相似度 ${pctText}${timeText}）`;

    repo.setTask(item.task.episodeId, item.task.platform, "published", detail, {
      url,
      publishedAt: item.video.publishedAt ?? now,
      publishedTitle: item.video.title.trim(),
    });
    repo.log(
      item.task.episodeId,
      item.task.platform,
      "auto-link",
      JSON.stringify({
        url,
        title: item.video.title.trim(),
        score: item.score,
        deltaHours: item.deltaHours,
      }),
    );
    matched.push({
      episodeId: item.task.episodeId,
      episodeName: item.task.episodeName,
      platform: item.task.platform,
      url,
      videoTitle: item.video.title.trim(),
      matchedTitle: item.matchedTitle,
      score: item.score,
      deltaHours: item.deltaHours,
    });
  }

  return matched;
}
