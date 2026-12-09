import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  autoMatchAccountVideoLinks,
  buildPublishPackage,
  notify,
  pluginInfo,
  safePackageDirName,
  testFeishu,
  validateProject,
  workspacePluginInfo,
  writePublishPackageFiles,
} from "@maitian/publish";
import {
  publishPlatformSchema,
  toPublishPlatform,
  type PublishPlatform,
} from "@maitian/shared";
import { isLoopbackRequest, isSameOriginWrite } from "../auth.js";
import { REPO_ROOT } from "../config.js";
import { extractJsonObject } from "../content-ai.js";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";
import {
  PathPickerBusyError,
  PathPickerUnsupportedError,
  cancelActivePicker,
  formatPickerError,
  pickLocalPath,
} from "../path-picker.js";

const execFileAsync = promisify(execFile);
const ALLOWED_VIDEO_EXT = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm"]);
const ALLOWED_COVER_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"]);
const MEDIA_MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".webm": "video/webm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".srt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
};
const MAX_OPEN_RANGE_BYTES = 8 * 1024 * 1024;
const COVER_SLOT_NAME: Record<string, string> = {
  "3x4": "cover-3x4",
  "4x3": "cover-4x3",
  "16x9": "cover-16x9",
  "1x1": "cover-1x1",
};

interface ReadinessItem {
  id: string;
  level: "error" | "warn" | "ok";
  label: string;
  detail: string;
  section: "media" | "copy" | "platforms" | "system";
  platform?: string;
}

const PLATFORM_COPY_RULES: Record<
  string,
  {
    label: string;
    titleField?: "title" | "shortTitle";
    bodyField: "desc" | "body" | "text" | "caption";
    titleMin?: number;
    titleMax?: number;
    bodyMax: number;
    bodyRequired?: boolean;
    bodyWarnOnly?: boolean;
    forbidAngleBrackets?: boolean;
  }
> = {
  bilibili: { label: "B站", titleField: "title", bodyField: "desc", titleMax: 80, bodyMax: 2000, bodyWarnOnly: true },
  xhs: { label: "小红书", titleField: "title", bodyField: "body", titleMax: 20, bodyMax: 1000 },
  douyin: { label: "抖音", titleField: "title", bodyField: "body", titleMax: 30, bodyMax: 1000 },
  channels: { label: "视频号", titleField: "shortTitle", bodyField: "body", titleMin: 6, titleMax: 16, bodyMax: 1000 },
  kuaishou: { label: "快手", titleField: "title", bodyField: "body", titleMax: 30, bodyMax: 500 },
  zhihu: { label: "知乎", titleField: "title", bodyField: "body", titleMax: 50, bodyMax: 2000, bodyWarnOnly: true },
  wechat: { label: "公众号", titleField: "title", bodyField: "body", titleMax: 64, bodyMax: 20000, bodyWarnOnly: true },
  youtube: { label: "YouTube", titleField: "title", bodyField: "desc", titleMax: 100, bodyMax: 5000, bodyWarnOnly: true, forbidAngleBrackets: true },
  x: { label: "X", bodyField: "text", bodyMax: 280, bodyRequired: true, bodyWarnOnly: true },
  instagram: { label: "Instagram", bodyField: "caption", bodyMax: 2200, bodyRequired: true },
  threads: { label: "Threads", bodyField: "text", bodyMax: 500, bodyRequired: true },
};

function computeEpisodeReadiness(
  ctx: AppContext,
  episode: { id: string; name: string; dir: string },
) {
  const settings = ctx.publishConfig.get();
  const plugin = pluginInfo(settings);
  const builtin = workspacePluginInfo();
  const pluginInstalled = Boolean(plugin.source);
  const resolvedDir = resolveEpisodeDir(ctx, episode.dir);
  const hasDir = Boolean(resolvedDir && fs.existsSync(resolvedDir));
  const media = hasDir ? listEpisodeMedia(resolvedDir) : [];
  const hasVideo = media.some((m) => m.kind === "video");
  const hasCover = media.some((m) => m.kind === "cover");

  let project: Record<string, unknown> | null = null;
  if (hasDir && fs.existsSync(path.join(resolvedDir, "publish.json"))) {
    try {
      project = JSON.parse(
        fs.readFileSync(path.join(resolvedDir, "publish.json"), "utf8"),
      ) as Record<string, unknown>;
    } catch {
      project = null;
    }
  }
  if (!project) {
    project = ctx.publishRepo.getSnapshot(episode.id)?.project ?? null;
  }

  const tasks = ctx.publishRepo.getTasks(episode.id);
  const activeTasks = tasks.filter((t) => t.state !== "skipped");
  const platformsObj =
    project?.platforms &&
    typeof project.platforms === "object" &&
    !Array.isArray(project.platforms)
      ? (project.platforms as Record<string, Record<string, unknown>>)
      : {};

  const items: ReadinessItem[] = [];
  if (!episode.name.trim()) {
    items.push({
      id: "title",
      level: "error",
      label: "作品标题未填写",
      detail: "请填写作品标题",
      section: "copy",
    });
  }

  if (activeTasks.length === 0) {
    items.push({
      id: "platforms",
      level: "error",
      label: "未选择发布平台",
      detail: "请至少勾选 1 个目标平台",
      section: "platforms",
    });
  } else {
    items.push({
      id: "platforms",
      level: "ok",
      label: `已选 ${activeTasks.length} 个平台`,
      detail: activeTasks.map((t) => PLATFORM_COPY_RULES[t.platform]?.label ?? t.platform).join("、"),
      section: "platforms",
    });
  }

  if (hasVideo) {
    const main = media.find((m) => m.kind === "video")!;
    items.push({
      id: "video",
      level: "ok",
      label: "视频成片已就绪",
      detail: main.name,
      section: "media",
    });
  } else {
    items.push({
      id: "video",
      level: "error",
      label: "缺少视频成片",
      detail: "请选择本地 .mp4 / .mov 成片（零拷贝关联）",
      section: "media",
    });
  }

  if (hasCover) {
    const coverSlots = media
      .filter((m) => m.kind === "cover")
      .map((m) => m.slot)
      .join(" / ");
    items.push({
      id: "cover",
      level: "ok",
      label: "封面图已就绪",
      detail: coverSlots,
      section: "media",
    });
  } else {
    items.push({
      id: "cover",
      level: "warn",
      label: "尚未选择封面图",
      detail: "建议至少关联 4:3 横版或 3:4 竖版封面",
      section: "media",
    });
  }

  const charLen = (v: unknown) => Array.from(String(v ?? "").trim()).length;
  let copyErrors = 0;
  for (const task of activeTasks) {
    const rule = PLATFORM_COPY_RULES[task.platform];
    if (!rule) continue;
    const pData = platformsObj[task.platform] ?? {};
    if (rule.titleField && rule.titleMax) {
      const titleRaw = String(pData[rule.titleField] ?? pData.title ?? pData.shortTitle ?? "").trim();
      const n = charLen(titleRaw);
      if (n === 0) {
        copyErrors += 1;
        items.push({
          id: `copy-title-${task.platform}`,
          level: "error",
          label: `${rule.label}标题为空`,
          detail: `请补充${rule.label}标题（≤ ${rule.titleMax} 字）`,
          section: "copy",
          platform: task.platform,
        });
      } else if (n > rule.titleMax) {
        copyErrors += 1;
        items.push({
          id: `copy-title-${task.platform}`,
          level: "error",
          label: `${rule.label}标题超出字数`,
          detail: `当前 ${n} 字，上限 ${rule.titleMax} 字`,
          section: "copy",
          platform: task.platform,
        });
      } else if (rule.titleMin && n < rule.titleMin) {
        items.push({
          id: `copy-title-min-${task.platform}`,
          level: "warn",
          label: `${rule.label}短标题偏短`,
          detail: `当前 ${n} 字，建议 ${rule.titleMin}–${rule.titleMax} 字`,
          section: "copy",
          platform: task.platform,
        });
      }
      if (rule.forbidAngleBrackets && /[<>]/.test(titleRaw)) {
        copyErrors += 1;
        items.push({
          id: `copy-title-char-${task.platform}`,
          level: "error",
          label: `${rule.label}标题含禁用字符`,
          detail: "不能包含 < 或 > 字符",
          section: "copy",
          platform: task.platform,
        });
      }
    }
    const bodyRaw = String(
      pData[rule.bodyField] ?? pData.desc ?? pData.body ?? pData.text ?? pData.caption ?? "",
    ).trim();
    const bn = charLen(bodyRaw);
    if (bn === 0 && rule.bodyRequired) {
      copyErrors += 1;
      items.push({
        id: `copy-body-${task.platform}`,
        level: "error",
        label: `${rule.label}正文为空`,
        detail: `请填写${rule.label}发布文案`,
        section: "copy",
        platform: task.platform,
      });
    } else if (bn > rule.bodyMax) {
      if (!rule.bodyWarnOnly) copyErrors += 1;
      items.push({
        id: `copy-body-len-${task.platform}`,
        level: rule.bodyWarnOnly ? "warn" : "error",
        label: `${rule.label}正文超出字数`,
        detail: `当前 ${bn} 字，上限 ${rule.bodyMax} 字`,
        section: "copy",
        platform: task.platform,
      });
    }
    if (rule.forbidAngleBrackets && /[<>]/.test(bodyRaw)) {
      copyErrors += 1;
      items.push({
        id: `copy-body-char-${task.platform}`,
        level: "error",
        label: `${rule.label}简介含禁用字符`,
        detail: "不能包含 < 或 > 字符",
        section: "copy",
        platform: task.platform,
      });
    }
  }
  if (copyErrors === 0 && activeTasks.length > 0) {
    items.push({
      id: "copy-ok",
      level: "ok",
      label: "各平台文案校验通过",
      detail: "标题与正文字数均符合规则",
      section: "copy",
    });
  }

  if (pluginInstalled) {
    items.push({
      id: "plugin",
      level: "ok",
      label: "麦田发布助手已启用",
      detail: plugin.version ? `v${plugin.version}` : "就绪",
      section: "system",
    });
  } else {
    items.push({
      id: "plugin",
      level: "error",
      label: "尚未启用麦田发布助手",
      detail: builtin
        ? "可直接一键启用内置自研插件"
        : "请在「系统与集成」完成插件启用",
      section: "system",
    });
  }

  const errorCount = items.filter((i) => i.level === "error").length;
  const warnCount = items.filter((i) => i.level === "warn").length;
  return {
    ready: errorCount === 0,
    errorCount,
    warnCount,
    pluginInstalled,
    builtinPluginAvailable: Boolean(builtin),
    hasDir,
    hasVideo,
    hasCover,
    activePlatformCount: activeTasks.length,
    items,
  };
}

function insideEpisodeDir(dir: string, rel: string): string {
  const root = path.resolve(dir);
  const target = path.resolve(root, rel);
  const diff = path.relative(root, target);
  if (!diff || diff.startsWith("..") || path.isAbsolute(diff)) {
    throw new HttpError(400, "非法的工程文件路径");
  }
  return target;
}

const MEDIA_REFS_FILE = ".maitian-media-refs.json";

type EpisodeMediaMode = "copy" | "hardlink" | "symlink" | "reference";

interface MediaRefEntry {
  path: string;
  mode: Exclude<EpisodeMediaMode, "copy">;
  linkedAt: string;
}

interface EpisodeMediaItem {
  name: string;
  rel: string;
  kind: "video" | "subtitle" | "cover";
  slot: string;
  platform?: string;
  bytes: number;
  updatedAt: string;
  mode: EpisodeMediaMode;
  sourcePath?: string;
}

function resolveEpisodeDir(ctx: AppContext, rawDir: string | null | undefined): string {
  const trimmed = (rawDir ?? "").trim();
  if (!trimmed) return "";
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return expandHome(trimmed);
  }
  if (path.isAbsolute(trimmed)) return path.resolve(trimmed);
  const rootRaw = (ctx.publishConfig.get().rootPath ?? "").trim();
  if (rootRaw) {
    const underRoot = path.resolve(expandHome(rootRaw), trimmed);
    if (fs.existsSync(underRoot)) return underRoot;
  }
  const underRepo = path.resolve(REPO_ROOT, trimmed);
  if (fs.existsSync(underRepo)) return underRepo;
  return rootRaw ? path.resolve(expandHome(rootRaw), trimmed) : underRepo;
}

function parseMediaByteRange(
  header: string,
  total: number,
  maxOpenChunk = MAX_OPEN_RANGE_BYTES,
): { start: number; end: number } | "invalid" {
  const firstSpec = header.trim().split(",")[0]?.trim() ?? "";
  const match = /^bytes=(\d*)-(\d*)$/i.exec(firstSpec);
  if (!match) return "invalid";
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return "invalid";
  if (total <= 0) return "invalid";
  if (!rawStart) {
    const suffix = Number.parseInt(rawEnd!, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    return { start: Math.max(0, total - suffix), end: total - 1 };
  }
  const start = Number.parseInt(rawStart, 10);
  if (!Number.isFinite(start) || start < 0 || start >= total) return "invalid";
  const end = rawEnd
    ? Math.min(total - 1, Number.parseInt(rawEnd, 10))
    : maxOpenChunk > 0
      ? Math.min(total - 1, start + maxOpenChunk - 1)
      : total - 1;
  if (!Number.isFinite(end) || end < start) return "invalid";
  return { start, end };
}

function buildAutoEpisodeTitle(ctx: AppContext): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const prefix = `${y}-${m}-${d}`;
  const existing = ctx.publishRepo.episodes();
  let maxSeq = 0;
  let todayCount = 0;
  const seqRe = new RegExp(`^${prefix}\\s*#(\\d+)$`);
  for (const ep of existing) {
    const match = seqRe.exec((ep.name || "").trim());
    if (match) {
      maxSeq = Math.max(maxSeq, Number.parseInt(match[1]!, 10));
    }
    if ((ep.createdAt || "").startsWith(prefix) || (ep.id || "").startsWith(prefix)) {
      todayCount += 1;
    }
  }
  const next = Math.max(maxSeq, todayCount) + 1;
  return `${prefix} #${String(next).padStart(2, "0")}`;
}

function parseCoverSlotInput(
  rawSlot: string,
  rawPlatform?: string,
): { slot: string; platform?: string } {
  const explicitPlat = (rawPlatform ?? "").trim().toLowerCase();
  const trimmedSlot = (rawSlot || "4x3").trim().toLowerCase();
  if (explicitPlat && /^[a-z0-9_-]{1,24}$/.test(explicitPlat)) {
    const ratio = trimmedSlot.includes(":")
      ? trimmedSlot.split(":").pop() || "4x3"
      : trimmedSlot;
    return { slot: ratio, platform: explicitPlat };
  }
  const colonIdx = trimmedSlot.indexOf(":");
  if (colonIdx > 0) {
    const plat = trimmedSlot.slice(0, colonIdx);
    const ratio = trimmedSlot.slice(colonIdx + 1) || "4x3";
    if (/^[a-z0-9_-]{1,24}$/.test(plat)) {
      return { slot: ratio, platform: plat };
    }
  }
  return { slot: trimmedSlot || "4x3" };
}

function parseCoverFilenameMeta(fileName: string): { slot: string; platform?: string } {
  const ext = path.extname(fileName).toLowerCase();
  const base = path.basename(fileName, ext).toLowerCase();
  const platMatch = /^platform-([a-z0-9_-]+)-(4x3|3x4|16x9|1x1)$/.exec(base);
  if (platMatch) {
    return { platform: platMatch[1], slot: platMatch[2]! };
  }
  return { slot: inferCoverSlot(fileName) };
}

function effectiveMediaUpdatedAt(stat: fs.Stats, ref?: MediaRefEntry): string {
  const mtime = stat.mtime.toISOString();
  if (ref?.linkedAt && ref.linkedAt > mtime) return ref.linkedAt;
  return mtime;
}

function normalizeRelKey(rel: string): string {
  return rel.replace(/\\/g, "/").replace(/^\/+/, "");
}

function readMediaRefs(dir: string): Record<string, MediaRefEntry> {
  if (!dir) return {};
  const file = path.join(dir, MEDIA_REFS_FILE);
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, MediaRefEntry> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const entry = v as Record<string, unknown>;
      const mode = entry.mode;
      if (
        typeof entry.path === "string" &&
        entry.path.trim() &&
        (mode === "hardlink" || mode === "symlink" || mode === "reference")
      ) {
        out[normalizeRelKey(k)] = {
          path: path.resolve(entry.path.trim()),
          mode,
          linkedAt:
            typeof entry.linkedAt === "string"
              ? entry.linkedAt
              : new Date().toISOString(),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeMediaRefs(dir: string, refs: Record<string, MediaRefEntry>): void {
  const file = path.join(dir, MEDIA_REFS_FILE);
  const keys = Object.keys(refs);
  if (!keys.length) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.writeFileSync(file, `${JSON.stringify(refs, null, 2)}\n`, "utf8");
}

function inferCoverSlot(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  const base = path.basename(fileName, ext).toLowerCase();
  if (base.includes("3x4")) return "3x4";
  if (base.includes("4x3")) return "4x3";
  if (base.includes("16x9")) return "16x9";
  if (base.includes("1x1")) return "1x1";
  return base;
}

function resolveEpisodeMediaTarget(dir: string, rel: string): string | null {
  const norm = normalizeRelKey(rel);
  const inside = insideEpisodeDir(dir, norm);
  try {
    if (fs.existsSync(inside) && fs.statSync(inside).isFile()) {
      return inside;
    }
  } catch {
    // Broken symlink or inaccessible inside file; fall through to allowlisted refs.
  }
  const ref = readMediaRefs(dir)[norm];
  if (ref && ref.mode === "reference") {
    try {
      if (fs.existsSync(ref.path) && fs.statSync(ref.path).isFile()) {
        return ref.path;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function ensureEpisodeDirForMedia(
  ctx: AppContext,
  ep: NonNullable<ReturnType<AppContext["publishRepo"]["getEpisode"]>>,
): string {
  let targetDir = resolveEpisodeDir(ctx, ep.dir);
  if (!targetDir) {
    ctx.publishConfig.ensureRootDir();
    const rootRaw = (ctx.publishConfig.get().rootPath ?? "").trim();
    const rootExpanded = expandHome(rootRaw);
    if (!rootExpanded || !fs.existsSync(rootExpanded)) {
      throw new HttpError(
        400,
        "该期尚未绑定本地素材目录，且系统未配置可用的工程根目录（rootPath）。请先在「系统与集成」配置根目录。",
      );
    }
    targetDir = resolveSafeChildDir(rootRaw, ep.id);
    fs.mkdirSync(targetDir, { recursive: true });
    const snapProject = ctx.publishRepo.getSnapshot(ep.id)?.project ?? null;
    if (snapProject && !fs.existsSync(path.join(targetDir, "publish.json"))) {
      fs.writeFileSync(
        path.join(targetDir, "publish.json"),
        `${JSON.stringify(snapProject, null, 2)}\n`,
        "utf8",
      );
    }
    ctx.publishRepo.upsertEpisode({
      id: ep.id,
      episode: ep.episode,
      name: ep.name,
      dir: targetDir,
      schedule: ep.schedule,
      libraryItemId: ep.libraryItemId,
    });
  } else {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  return targetDir;
}

function clearPreviousSlotFiles(
  targetDir: string,
  kind: "video" | "video_ig" | "subtitle" | "cover",
  slot: string,
  keepRel: string,
  refs: Record<string, MediaRefEntry>,
  platform?: string,
): void {
  const normKeep = normalizeRelKey(keepRel);
  const removeIfOther = (rel: string) => {
    const norm = normalizeRelKey(rel);
    if (norm === normKeep) return;
    try {
      const full = insideEpisodeDir(targetDir, norm);
      try {
        fs.lstatSync(full);
        fs.unlinkSync(full);
      } catch {
        // Not physically present.
      }
    } catch {
      // Ignore invalid rel.
    }
    delete refs[norm];
  };

  if (kind === "video") {
    for (const ext of ALLOWED_VIDEO_EXT) removeIfOther(`成片${ext}`);
  } else if (kind === "video_ig") {
    for (const ext of ALLOWED_VIDEO_EXT) removeIfOther(`成片-ig${ext}`);
  } else if (kind === "subtitle") {
    removeIfOther("字幕.srt");
    removeIfOther("字幕.vtt");
  } else if (platform && COVER_SLOT_NAME[slot]) {
    const base = `platform-${platform}-${slot}`;
    for (const ext of ALLOWED_COVER_EXT) removeIfOther(`封面/${base}${ext}`);
  } else if (COVER_SLOT_NAME[slot]) {
    const base = COVER_SLOT_NAME[slot];
    for (const ext of ALLOWED_COVER_EXT) removeIfOther(`封面/${base}${ext}`);
  }
}

function computeCanonicalMediaRel(
  kind: "video" | "video_ig" | "subtitle" | "cover",
  slot: string,
  filename: string,
  targetDir: string,
  platform?: string,
): string {
  const origExt = path.extname(filename || "").toLowerCase();
  if (kind === "video") {
    if (!ALLOWED_VIDEO_EXT.has(origExt)) {
      throw new HttpError(400, "成片仅支持 mp4 / mov / m4v / mkv / webm 格式");
    }
    return origExt === ".mp4" ? "成片.mp4" : `成片${origExt}`;
  }
  if (kind === "video_ig") {
    if (!ALLOWED_VIDEO_EXT.has(origExt)) {
      throw new HttpError(400, "Instagram 成片仅支持视频格式");
    }
    return origExt === ".mp4" ? "成片-ig.mp4" : `成片-ig${origExt}`;
  }
  if (kind === "subtitle") {
    if (origExt !== ".srt" && origExt !== ".vtt") {
      throw new HttpError(400, "字幕仅支持 .srt / .vtt 格式");
    }
    return origExt === ".vtt" ? "字幕.vtt" : "字幕.srt";
  }
  if (!ALLOWED_COVER_EXT.has(origExt)) {
    throw new HttpError(400, "封面仅支持 png / jpg / jpeg / webp / avif / gif 格式");
  }
  const normExt = origExt === ".jpeg" ? ".jpg" : origExt;
  const base =
    platform && COVER_SLOT_NAME[slot]
      ? `platform-${platform}-${slot}`
      : COVER_SLOT_NAME[slot] ??
        safePackageDirName(path.basename(filename || "cover", origExt), "cover");
  fs.mkdirSync(path.join(targetDir, "封面"), { recursive: true });
  return `封面/${base}${normExt}`;
}

function listEpisodeMedia(dir: string): EpisodeMediaItem[] {
  if (!dir || !fs.existsSync(dir)) return [];
  const refs = readMediaRefs(dir);
  const seen = new Set<string>();
  const items: EpisodeMediaItem[] = [];
  const scanTop = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of scanTop) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    const rel = entry.name;
    const ref = refs[rel];
    const mode: EpisodeMediaMode = entry.isSymbolicLink()
      ? "symlink"
      : ref?.mode === "hardlink" || ref?.mode === "symlink"
        ? ref.mode
        : "copy";
    if (ALLOWED_VIDEO_EXT.has(ext)) {
      seen.add(rel);
      items.push({
        name: ref ? path.basename(ref.path) : entry.name,
        rel,
        kind: "video",
        slot: entry.name.toLowerCase().includes("-ig") ? "instagram" : "main",
        bytes: stat.size,
        updatedAt: effectiveMediaUpdatedAt(stat, ref),
        mode,
        ...(ref ? { sourcePath: ref.path } : {}),
      });
    } else if (ext === ".srt" || ext === ".vtt") {
      seen.add(rel);
      items.push({
        name: ref ? path.basename(ref.path) : entry.name,
        rel,
        kind: "subtitle",
        slot: "main",
        bytes: stat.size,
        updatedAt: effectiveMediaUpdatedAt(stat, ref),
        mode,
        ...(ref ? { sourcePath: ref.path } : {}),
      });
    }
  }
  const coverDir = path.join(dir, "封面");
  if (fs.existsSync(coverDir)) {
    let coverDirIsDir = false;
    try {
      coverDirIsDir = fs.statSync(coverDir).isDirectory();
    } catch {
      coverDirIsDir = false;
    }
    if (coverDirIsDir) {
      for (const entry of fs.readdirSync(coverDir, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_COVER_EXT.has(ext)) continue;
        const full = path.join(coverDir, entry.name);
        let stat: fs.Stats;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }
        if (!stat.isFile()) continue;
        const rel = `封面/${entry.name}`;
        const ref = refs[rel];
        const mode: EpisodeMediaMode = entry.isSymbolicLink()
          ? "symlink"
          : ref?.mode === "hardlink" || ref?.mode === "symlink"
            ? ref.mode
            : "copy";
        const meta = parseCoverFilenameMeta(entry.name);
        seen.add(rel);
        items.push({
          name: ref ? path.basename(ref.path) : entry.name,
          rel,
          kind: "cover",
          slot: meta.slot,
          ...(meta.platform ? { platform: meta.platform } : {}),
          bytes: stat.size,
          updatedAt: effectiveMediaUpdatedAt(stat, ref),
          mode,
          ...(ref ? { sourcePath: ref.path } : {}),
        });
      }
    }
  }
  // Include cross-drive zero-copy reference entries that do not sit physically inside dir.
  for (const [relKey, ref] of Object.entries(refs)) {
    if (ref.mode !== "reference" || seen.has(relKey)) continue;
    let stat: fs.Stats;
    try {
      if (!fs.existsSync(ref.path)) continue;
      stat = fs.statSync(ref.path);
      if (!stat.isFile()) continue;
    } catch {
      continue;
    }
    const ext = path.extname(ref.path).toLowerCase();
    if (relKey.startsWith("封面/")) {
      if (!ALLOWED_COVER_EXT.has(ext)) continue;
      const meta = parseCoverFilenameMeta(path.basename(relKey));
      items.push({
        name: path.basename(ref.path),
        rel: relKey,
        kind: "cover",
        slot: meta.slot,
        ...(meta.platform ? { platform: meta.platform } : {}),
        bytes: stat.size,
        updatedAt: effectiveMediaUpdatedAt(stat, ref),
        mode: "reference",
        sourcePath: ref.path,
      });
    } else if (ALLOWED_VIDEO_EXT.has(ext)) {
      items.push({
        name: path.basename(ref.path),
        rel: relKey,
        kind: "video",
        slot: relKey.toLowerCase().includes("-ig") ? "instagram" : "main",
        bytes: stat.size,
        updatedAt: effectiveMediaUpdatedAt(stat, ref),
        mode: "reference",
        sourcePath: ref.path,
      });
    } else if (ext === ".srt" || ext === ".vtt") {
      items.push({
        name: path.basename(ref.path),
        rel: relKey,
        kind: "subtitle",
        slot: "main",
        bytes: stat.size,
        updatedAt: effectiveMediaUpdatedAt(stat, ref),
        mode: "reference",
        sourcePath: ref.path,
      });
    }
  }
  return items;
}

function projectMediaValue(item: EpisodeMediaItem | undefined): string | null {
  if (!item) return null;
  if (item.mode === "reference" && item.sourcePath) {
    return item.sourcePath;
  }
  return item.rel;
}

function syncProjectMediaFromDisk(
  ctx: AppContext,
  episodeId: string,
  dir: string,
) {
  const media = listEpisodeMedia(dir);
  const mainVideo = projectMediaValue(
    media.find((m) => m.kind === "video" && m.rel === "成片.mp4") ??
      media.find((m) => m.kind === "video" && m.slot === "main"),
  );
  const igVideo = projectMediaValue(
    media.find((m) => m.kind === "video" && m.slot === "instagram"),
  );
  const subtitle = projectMediaValue(
    media.find((m) => m.kind === "subtitle" && m.rel === "字幕.srt") ??
      media.find((m) => m.kind === "subtitle"),
  );
  const covers: Record<string, string> = {};
  const overridesByPlatform: Record<string, Record<string, string>> = {};
  for (const item of media) {
    if (item.kind !== "cover") continue;
    const val = projectMediaValue(item) ?? item.rel;
    if (item.platform) {
      covers[`${item.platform}:${item.slot}`] = val;
      overridesByPlatform[item.platform] ??= {};
      overridesByPlatform[item.platform]![item.slot] = val;
    } else if (!covers[item.slot]) {
      covers[item.slot] = val;
    }
  }
  const pickFor = (plat: string, ...keys: string[]) => {
    const out: string[] = [];
    for (const k of keys) {
      if (covers[k]) out.push(k);
      else if (covers[`${plat}:${k}`]) out.push(`${plat}:${k}`);
    }
    return out;
  };
  const applyMedia = (project: Record<string, unknown>) => {
    project.video = mainVideo;
    if (subtitle) project.subtitle = subtitle;
    else delete project.subtitle;
    project.covers = covers;
    const platforms =
      project.platforms &&
      typeof project.platforms === "object" &&
      !Array.isArray(project.platforms)
        ? (project.platforms as Record<string, Record<string, unknown>>)
        : {};
    for (const [platKey, platObj] of Object.entries(platforms)) {
      const ov = overridesByPlatform[platKey];
      if (ov && Object.keys(ov).length) platObj.coverOverrides = ov;
      else delete platObj.coverOverrides;
    }
    if (platforms.bilibili) platforms.bilibili.covers = pickFor("bilibili", "4x3", "16x9", "3x4").slice(0, 1);
    if (platforms.xhs) platforms.xhs.covers = pickFor("xhs", "3x4", "4x3", "1x1").slice(0, 1);
    if (platforms.douyin) platforms.douyin.covers = pickFor("douyin", "4x3", "3x4");
    if (platforms.channels) platforms.channels.covers = pickFor("channels", "4x3", "3x4");
    if (platforms.kuaishou) platforms.kuaishou.covers = pickFor("kuaishou", "4x3", "3x4");
    if (platforms.zhihu) platforms.zhihu.covers = pickFor("zhihu", "16x9", "4x3", "3x4").slice(0, 1);
    if (platforms.wechat) platforms.wechat.covers = pickFor("wechat", "16x9", "4x3", "3x4").slice(0, 1);
    if (platforms.youtube) platforms.youtube.covers = pickFor("youtube", "16x9", "4x3").slice(0, 1);
    if (platforms.instagram) {
      platforms.instagram.covers = pickFor("instagram", "16x9", "4x3").slice(0, 1);
      if (igVideo) platforms.instagram.video = igVideo;
      else delete platforms.instagram.video;
    }
  };
  const jsonPath = path.join(dir, "publish.json");
  let updated: Record<string, unknown> | null = null;
  if (fs.existsSync(jsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as Record<string, unknown>;
      applyMedia(parsed);
      fs.writeFileSync(jsonPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
      updated = parsed;
    } catch {
      // Ignore corrupt publish.json
    }
  }
  const snap = ctx.publishRepo.getSnapshot(episodeId)?.project ?? null;
  if (updated) {
    ctx.publishRepo.saveSnapshot(episodeId, updated, true);
  } else if (snap && typeof snap === "object") {
    const clone = structuredClone(snap);
    applyMedia(clone);
    ctx.publishRepo.saveSnapshot(episodeId, clone, true);
  }
  return media;
}

let cachedWinSid: string | null = null;
let autostartCache: {
  at: number;
  value: {
    supported: boolean;
    platform: NodeJS.Platform;
    installed: boolean;
    state: string;
    scriptPath: string;
    command: string;
    detail: string;
  };
} | null = null;
const AUTOSTART_CACHE_TTL_MS = 60_000;

async function resolveWindowsSid(): Promise<string> {
  if (cachedWinSid !== null) return cachedWinSid;
  try {
    const { stdout } = await execFileAsync(
      "whoami.exe",
      ["/user", "/fo", "csv", "/nh"],
      { timeout: 3000, windowsHide: true },
    );
    const sid = stdout.trim().split(",").pop()?.replace(/"/g, "").trim() || "";
    cachedWinSid = sid;
    return sid;
  } catch {
    return "";
  }
}

async function queryAutostartStatus(force = false) {
  if (
    !force &&
    autostartCache &&
    Date.now() - autostartCache.at < AUTOSTART_CACHE_TTL_MS
  ) {
    return autostartCache.value;
  }
  const platform = process.platform;
  let value: NonNullable<typeof autostartCache>["value"];
  if (platform === "win32") {
    const scriptPath = path.join(REPO_ROOT, "scripts", "install-windows-autostart.ps1");
    const command = `powershell -ExecutionPolicy Bypass -File "${scriptPath}"`;
    const supported = fs.existsSync(scriptPath);
    try {
      const sid = await resolveWindowsSid();
      if (!sid) throw new Error("无法获取当前 Windows 用户 SID");
      try {
        const { stdout } = await execFileAsync(
          "schtasks.exe",
          ["/Query", "/TN", `\\MaitianDaemon-${sid}`, "/FO", "CSV", "/NH"],
          { timeout: 3000, windowsHide: true },
        );
        const cols = stdout
          .trim()
          .split(/\r?\n/)[0]
          ?.split(",")
          .map((c) => c.replace(/^"|"$/g, "").trim());
        const state = cols?.[2] || "Ready";
        value = {
          supported,
          platform,
          installed: true,
          state,
          scriptPath,
          command,
          detail: `Windows 计划任务状态：${state}`,
        };
      } catch {
        value = {
          supported,
          platform,
          installed: false,
          state: "未启用",
          scriptPath,
          command,
          detail: "尚未注册 Windows 登录自启任务",
        };
      }
    } catch (error) {
      value = {
        supported,
        platform,
        installed: false,
        state: "未知",
        scriptPath,
        command,
        detail: error instanceof Error ? error.message : "查询自启状态失败",
      };
    }
  } else if (platform === "darwin") {
    const scriptPath = path.join(REPO_ROOT, "scripts", "install-launchd.sh");
    const plist = path.join(os.homedir(), "Library", "LaunchAgents", "com.maitian.daemon.plist");
    const installed = fs.existsSync(plist);
    value = {
      supported: fs.existsSync(scriptPath),
      platform,
      installed,
      state: installed ? "已注册" : "未启用",
      scriptPath,
      command: `bash "${scriptPath}"`,
      detail: installed ? `已存在 ${plist}` : "尚未安装 launchd 自启配置",
    };
  } else {
    value = {
      supported: false,
      platform,
      installed: false,
      state: "暂不支持",
      scriptPath: "",
      command: "",
      detail: `当前系统（${platform}）请使用 systemd / pm2 托管 pnpm start。`,
    };
  }
  autostartCache = { at: Date.now(), value };
  return value;
}

const episodeParams = z.object({ id: z.string().min(1) });
const coverQuery = z.object({ k: z.string().max(40).default("") });
const shotQuery = z.object({ p: z.string().min(1).max(40) });
const widgetQuery = z.object({ t: z.string().max(200).optional() });
const syncBody = z.object({
  platforms: z.array(z.string().min(1).max(40)).max(20).optional(),
});
const followerBody = z.object({
  only: z.array(z.string().min(1).max(40)).max(20).optional(),
  skip: z.array(z.string().min(1).max(40)).max(20).optional(),
});
const platformBody = z.object({
  platforms: z.array(z.string().min(1).max(40)).max(20).optional(),
});
const feishuTestBody = z.object({
  webhook: z.string().max(2000).optional(),
});
const runBody = z.object({
  dir: z.string().min(1).max(4000),
  only: z.array(z.string().min(1).max(40)).max(20).nullable().optional(),
  force: z.boolean().optional(),
  now: z.boolean().optional(),
});
const widgetGuideQuery = z.object({
  base: z.string().url().max(2000).optional(),
});
const taskParams = z.object({
  id: z.string().min(1),
  platform: z.string().min(1),
});
const createBody = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  episode: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  dir: z.string().trim().max(4000).optional(),
  schedule: z.string().trim().max(80).nullable().optional(),
  libraryItemId: z.number().int().positive().nullable().optional(),
});
const taskBody = z.object({
  state: z.string().trim().min(1).max(40),
  detail: z.string().max(2000).optional(),
  url: z.string().trim().max(4000).nullable().optional(),
  tabId: z.number().int().nullable().optional(),
  publishedAt: z.string().trim().max(80).nullable().optional(),
  publishedTitle: z.string().trim().max(500).nullable().optional(),
});
const settingsBody = z.record(z.string(), z.unknown());
const widgetImgQuery = z.object({
  t: z.string().max(200).optional(),
  k: z.string().max(40).default("4x3"),
  w: z.string().max(16).optional(),
});
const libraryItemParams = z.object({
  personaId: z.string().min(1),
  id: z.coerce.number().int().positive(),
});
const publishPackageBody = z.object({
  mode: z.enum(["preview", "create"]).default("preview"),
  forceUpdate: z.boolean().optional(),
  platforms: z.array(publishPlatformSchema).min(1).max(11).optional(),
  episode: z.number().int().positive().nullable().optional(),
  series: z.string().trim().max(120).optional(),
  schedule: z.string().trim().max(80).nullable().optional(),
  dirName: z.string().trim().max(120).optional(),
  writeFiles: z.boolean().optional(),
});
const episodePatchBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  episode: z.number().int().positive().nullable().optional(),
  schedule: z.string().trim().max(80).nullable().optional(),
  dir: z.string().trim().max(4000).optional(),
  series: z.string().trim().max(120).nullable().optional(),
});
const runtimeConfigPatchBody = z.object({
  datax: z
    .object({
      apiKey: z.string().max(400).nullable().optional(),
      baseUrl: z.string().max(500).nullable().optional(),
      dailyBudgetUsd: z.number().min(0).max(10000).nullable().optional(),
      minIntervalMs: z.number().int().min(0).max(60000).nullable().optional(),
      timeoutMs: z.number().int().min(1000).max(600000).nullable().optional(),
    })
    .optional(),
  agent: z
    .object({
      provider: z.string().max(80).nullable().optional(),
      model: z.string().max(160).nullable().optional(),
      apiKey: z.string().max(400).nullable().optional(),
      baseUrl: z.string().max(500).nullable().optional(),
      apiFormat: z
        .enum([
          "auto",
          "openai-completions",
          "openai-responses",
          "anthropic-messages",
          "google-generative-ai",
          "mistral-conversations",
          "azure-openai-responses",
        ])
        .nullable()
        .optional(),
    })
    .optional(),
  mcp: z
    .object({
      token: z.string().max(400).nullable().optional(),
    })
    .optional(),
});
const standalonePackageBody = z.object({
  mode: z.enum(["preview", "create"]).default("preview"),
  title: z.string().trim().max(200).optional().default(""),
  angle: z.string().max(4000).optional(),
  body: z.string().max(40000).optional(),
  notes: z.string().max(4000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  platforms: z.array(publishPlatformSchema).min(1).max(11).optional(),
  episode: z.number().int().positive().nullable().optional(),
  series: z.string().trim().max(120).optional(),
  schedule: z.string().trim().max(80).nullable().optional(),
  dirName: z.string().trim().max(120).optional(),
  writeFiles: z.boolean().optional(),
});

function offlineValidateEpisode(
  episode: { id: string; name: string; dir: string },
  project: Record<string, unknown> | null,
  hasDir: boolean,
  pluginInstalled: boolean,
) {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!hasDir) {
    warnings.push("尚未绑定本地工程目录（仅保存了数据库快照），配置根目录并写入文件后才能执行自动填写。");
  } else if (!fs.existsSync(path.join(episode.dir, "publish.json"))) {
    errors.push("工程目录中缺少 publish.json。");
  }
  if (!pluginInstalled) {
    warnings.push("未检测到「麦田发布助手」Chrome 插件，当前为内置规则校验；自动填写前需在专用 Chrome 安装该插件。");
  }
  if (!project) {
    errors.push("缺少发布工程配置数据（publish.json 或数据库快照）。");
  } else {
    const video = typeof project.video === "string" ? project.video.trim() : "";
    if (hasDir) {
      const candidate = video || "成片.mp4";
      if (!fs.existsSync(path.join(episode.dir, candidate))) {
        warnings.push(`目录中未找到视频文件「${candidate}」，放入成片后再开跑。`);
      }
    }
    const covers =
      project.covers && typeof project.covers === "object" && !Array.isArray(project.covers)
        ? (project.covers as Record<string, unknown>)
        : {};
    const coverKeys = Object.keys(covers);
    if (!coverKeys.length) {
      warnings.push("尚未配置封面图（建议准备 3x4 竖版与 4x3 横版封面）。");
    } else if (hasDir) {
      for (const [k, rel] of Object.entries(covers)) {
        if (typeof rel === "string" && rel && !fs.existsSync(path.resolve(episode.dir, rel))) {
          errors.push(`封面 ${k} 文件不存在：${rel}`);
        }
      }
    }
    const platforms =
      project.platforms && typeof project.platforms === "object" && !Array.isArray(project.platforms)
        ? (project.platforms as Record<string, Record<string, unknown>>)
        : {};
    const active = Object.entries(platforms).filter(([, v]) => v && !v.skip);
    if (!active.length) errors.push("至少需要启用 1 个目标平台。");
    const len = (value: unknown) => Array.from(String(value ?? "").trim()).length;
    const limits: Record<
      string,
      Array<{
        field: string;
        label: string;
        required?: boolean;
        min?: number;
        max: number;
        warnOnly?: boolean;
        forbidAngleBrackets?: boolean;
      }>
    > = {
      bilibili: [
        { field: "title", label: "B站标题", required: true, max: 80 },
        { field: "desc", label: "B站简介", max: 2000, warnOnly: true },
      ],
      xhs: [
        { field: "title", label: "小红书标题", required: true, max: 20 },
        { field: "body", label: "小红书正文", max: 1000 },
      ],
      douyin: [
        { field: "title", label: "抖音标题", required: true, max: 30 },
        { field: "body", label: "抖音正文", max: 1000 },
      ],
      channels: [
        { field: "shortTitle", label: "视频号短标题", required: true, min: 6, max: 16 },
        { field: "body", label: "视频号描述", max: 1000 },
      ],
      kuaishou: [
        { field: "title", label: "快手标题", required: true, max: 30 },
        { field: "body", label: "快手正文", max: 500 },
      ],
      zhihu: [
        { field: "title", label: "知乎标题", required: true, max: 50 },
        { field: "body", label: "知乎正文", max: 2000, warnOnly: true },
      ],
      wechat: [
        { field: "title", label: "公众号标题", required: true, max: 64 },
        { field: "digest", label: "公众号摘要", max: 120, warnOnly: true },
      ],
      youtube: [
        { field: "title", label: "YouTube 标题", required: true, max: 100, forbidAngleBrackets: true },
        { field: "desc", label: "YouTube 简介", max: 5000, warnOnly: true, forbidAngleBrackets: true },
      ],
      x: [{ field: "text", label: "X 推文", required: true, max: 280, warnOnly: true }],
      instagram: [{ field: "caption", label: "Instagram 配文", required: true, max: 2200 }],
      threads: [{ field: "text", label: "Threads 正文", required: true, max: 500 }],
    };
    for (const [id, data] of active) {
      const rules = limits[id];
      if (!rules) continue;
      for (const rule of rules) {
        const rawText = String(data[rule.field] ?? "").trim();
        const n = len(rawText);
        if (n === 0) {
          if (rule.required) errors.push(`${rule.label}不能为空。`);
          continue;
        }
        if (rule.min && n < rule.min) {
          warnings.push(`${rule.label}当前 ${n} 字，建议 ${rule.min}–${rule.max} 字。`);
        } else if (n > rule.max) {
          const msg = `${rule.label}当前 ${n} 字，超过 ${rule.max} 字上限。`;
          if (rule.warnOnly) warnings.push(msg);
          else errors.push(msg);
        }
        if (rule.forbidAngleBrackets && /[<>]/.test(rawText)) {
          errors.push(`${rule.label}不能包含 < 或 > 字符。`);
        }
      }
    }
  }
  const lines = [`工程：${episode.name}（${episode.id}）`];
  for (const w of warnings) lines.push(`⚠️ ${w}`);
  for (const e of errors) lines.push(`❌ ${e}`);
  lines.push(errors.length ? `校验未通过：${errors.length} 个问题` : "✅ 基础校验通过");
  return {
    mode: "offline" as const,
    ok: errors.length === 0,
    errors,
    warnings,
    text: lines.join("\n"),
    pluginInstalled,
    hasDir,
  };
}

function expandHome(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(REPO_ROOT, trimmed);
}

function resolveSafeChildDir(root: string, dirName: string): string {
  const resolvedRoot = path.resolve(expandHome(root));
  const safeName = safePackageDirName(dirName, "episode");
  const target = path.resolve(resolvedRoot, safeName);
  const rel = path.relative(resolvedRoot, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new HttpError(400, "工程目录名称不合法");
  }
  return target;
}

function defaultPlatformsForItem(item: {
  targetPlatforms: PublishPlatform[];
  platform: string | null;
}): PublishPlatform[] {
  if (item.targetPlatforms.length) return item.targetPlatforms;
  if (item.platform) {
    const mapped = toPublishPlatform(item.platform);
    if (mapped) return [mapped];
  }
  return ["bilibili", "douyin", "xhs", "channels"];
}

function syncLibraryItemOnPublished(ctx: AppContext, episodeId: string): void {
  const episode = ctx.publishRepo.getEpisode(episodeId);
  if (!episode?.libraryItemId) return;
  const tasks = ctx.publishRepo.getTasks(episodeId);
  if (!tasks.some((task) => task.state === "published")) return;
  const item = ctx.core.library.get(episode.libraryItemId);
  if (!item) return;
  if (item.status === "saved" || item.status === "scripting") {
    ctx.core.library.update(
      item.id,
      { status: "used", episodeId: episode.id },
      { source: "publish-sync" },
    );
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(400, "invalid request", result.error.issues);
  return result.data;
}

function assertNotDemo(ctx: AppContext): void {
  if (ctx.config.demo) {
    throw new HttpError(
      400,
      "演示模式只展示样例，不连接平台或发送通知。",
    );
  }
}

function assertJsonWrite(
  request: { headers: Record<string, string | string[] | undefined>; socket: unknown },
  rejectSameSite = false,
): void {
  if (!isSameOriginWrite(request as any, rejectSameSite)) {
    throw new HttpError(403, "不接受其他网站发起的操作");
  }
  const contentType = String(request.headers["content-type"] ?? "");
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new HttpError(415, rejectSameSite ? "只接受 JSON 请求" : "请发送 JSON");
  }
  const length = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(length) && length > 64 * 1024) {
    throw new HttpError(413, "请求太大");
  }
}

function widgetsEnabled(ctx: AppContext, provided: string | undefined) {
  const token = ctx.publishConfig.get().web?.widgetToken ?? "";
  if (!token || !provided) return false;
  const left = Buffer.from(token);
  const right = Buffer.from(provided);
  return (
    left.length === right.length && crypto.timingSafeEqual(left, right)
  );
}

function widgetScript(
  ctx: AppContext,
  file: string,
  base?: string,
) {
  const settings = ctx.publishConfig.get();
  const token = settings.web?.widgetToken ?? "";
  const origin =
    base ||
    (typeof settings.tunnel?.base === "string"
      ? settings.tunnel.base
      : "") ||
    (typeof settings.tunnel?.url === "string"
      ? settings.tunnel.url
      : "") ||
    `http://127.0.0.1:${ctx.config.port}`;
  return fs
    .readFileSync(
      path.join(REPO_ROOT, "scripts", "widget", file),
      "utf8",
    )
    .replace("__MAITIAN_URL__", origin)
    .replace("__WIDGET_TOKEN__", token)
    .replaceAll("/api/widget", "/api/publish/widget");
}

function widgetLoader(ctx: AppContext, base?: string) {
  return widgetScript(ctx, "maitian-loader.js", base);
}

export function registerPublishRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.get("/api/publish/status", async () => ctx.publish.status());

  app.get("/api/publish/widget", async (request, reply) => {
    const { t } = parse(widgetQuery, request.query);
    const header = request.headers["x-widget-token"];
    const provided =
      t ?? (typeof header === "string" ? header : undefined);
    if (!widgetsEnabled(ctx, provided))
      return reply.status(401).send({ error: "小组件口令不对" });
    return ctx.publishLegacy.widgetData();
  });

  app.get("/api/publish/widget/code", async (request, reply) => {
    const { t } = parse(widgetQuery, request.query);
    const header = request.headers["x-widget-token"];
    const provided =
      t ?? (typeof header === "string" ? header : undefined);
    if (!widgetsEnabled(ctx, provided))
      return reply.status(401).send();
    return reply
      .type("text/javascript; charset=utf-8")
      .send(widgetScript(ctx, "maitian-widget.js"));
  });

  app.get("/api/publish/widget/img", async (request, reply) => {
    const { t, k } = parse(widgetImgQuery, request.query);
    const header = request.headers["x-widget-token"];
    const provided =
      t ?? (typeof header === "string" ? header : undefined);
    if (!widgetsEnabled(ctx, provided))
      return reply.status(401).send();
    if (k === "avatar") {
      const avatar = ctx.publishConfig.get().web?.avatar;
      if (!avatar || typeof avatar !== "string")
        return reply.status(404).send();
      const file = path.resolve(REPO_ROOT, avatar);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile())
        return reply.status(404).send();
      const mime = /\.png$/i.test(file)
        ? "image/png"
        : /\.webp$/i.test(file)
          ? "image/webp"
          : "image/jpeg";
      return reply
        .header("cache-control", "max-age=300")
        .type(mime)
        .send(fs.readFileSync(file));
    }
    const latest = ctx.publishRepo.episodes()[0];
    if (!latest) return reply.status(404).send();
    const cover = ctx.publishLegacy.cover(latest.id, k);
    if (!cover) return reply.status(404).send();
    return reply
      .header("cache-control", "max-age=300")
      .type(cover.mime)
      .send(fs.readFileSync(cover.file));
  });

  app.get("/api/publish/legacy/widget", async (request, reply) => {
    const { base } = parse(widgetGuideQuery, request.query);
    const token = ctx.publishConfig.get().web?.widgetToken ?? "";
    if (!token)
      return {
        enabled: false,
        code: "",
        html: '<meta charset="utf-8">请先在系统设置中配置小组件口令（web.widgetToken）',
      };
    return {
      enabled: true,
      code: widgetLoader(ctx, base),
      html: "",
    };
  });

  app.get("/api/publish/overview", async () => ctx.publish.overview());

  app.get("/api/publish/episodes", async () => ({
    items: ctx.publish.episodes(),
  }));

  app.get("/api/publish/traffic", async () => ctx.publish.traffic());

  app.get("/api/publish/calendar", async () => ctx.publish.calendar());

  app.get("/api/publish/episodes/:id/cover", async (request, reply) => {
    const { id } = parse(episodeParams, request.params);
    const { k } = parse(coverQuery, request.query);
    const cover = ctx.publishLegacy.cover(id, k);
    if (!cover) return reply.status(404).send();
    return reply.type(cover.mime).send(fs.readFileSync(cover.file));
  });

  app.get("/api/publish/episodes/:id/shot", async (request, reply) => {
    const { id } = parse(episodeParams, request.params);
    const { p } = parse(shotQuery, request.query);
    const shot = ctx.publishLegacy.shot(id, p);
    if (!shot) return reply.status(404).send();
    return reply.type(shot.mime).send(fs.readFileSync(shot.file));
  });

  app.get("/api/publish/legacy/overview", async () =>
    ctx.publishLegacy.overview(),
  );

  app.get("/api/publish/legacy/board", async () =>
    ctx.publishLegacy.board(),
  );

  app.get("/api/publish/legacy/traffic", async () =>
    ctx.publishLegacy.traffic(),
  );

  app.get("/api/publish/legacy/system", async () =>
    ctx.publishLegacy.system(),
  );

  app.post("/api/publish/episodes/:id/sync", async (request) => {
    assertNotDemo(ctx);
    const { id } = parse(episodeParams, request.params);
    const body = parse(syncBody, request.body ?? {});
    const result = await ctx.publishActions.syncEpisode(id, body.platforms);
    syncLibraryItemOnPublished(ctx, id);
    return result;
  });

  app.post("/api/publish/episodes/:id/metrics", async (request) => {
    assertNotDemo(ctx);
    const { id } = parse(episodeParams, request.params);
    const body = parse(
      z.object({ skip: z.array(z.string().max(40)).max(20).optional() }),
      request.body ?? {},
    );
    return ctx.publishActions.collectMetrics(id, { skip: body.skip });
  });

  app.post("/api/publish/metrics", async (request) => {
    assertNotDemo(ctx);
    const body = parse(
      z.object({ skip: z.array(z.string().max(40)).max(20).optional() }),
      request.body ?? {},
    );
    return ctx.publishActions.collectAllMetrics(body.skip);
  });

  app.post("/api/publish/plan", async (request) => {
    assertNotDemo(ctx);
    const body = parse(runBody.partial(), request.body ?? {});
    if (body.dir) {
      const name = ctx.publishActions.planDirectory(
        path.resolve(body.dir),
      );
      return { planned: name ? [name] : [], name };
    }
    return { planned: ctx.publishActions.scanPlans() };
  });

  app.post("/api/publish/adopt", async (request) => {
    assertNotDemo(ctx);
    const body = parse(runBody.pick({ dir: true }), request.body ?? {});
    return ctx.publishActions.adoptEpisode(
      path.resolve(body.dir),
    );
  });

  app.post("/api/publish/run", async (request) => {
    assertNotDemo(ctx);
    const body = parse(runBody, request.body ?? {});
    return ctx.publishActions.publishEpisode(body.dir, {
      only: body.only,
      force: body.force,
      now: body.now,
    });
  });

  app.post("/api/publish/submit", async (request) => {
    assertNotDemo(ctx);
    const body = parse(
      z.object({
        id: z.string().min(1).max(200),
        platform: z.string().min(1).max(40),
      }),
      request.body ?? {},
    );
    const result = await ctx.publishActions.submitEpisode(
      body.id,
      body.platform,
    );
    syncLibraryItemOnPublished(ctx, body.id);
    return result;
  });

  app.post("/api/publish/packages", async (request, reply) => {
    const body = parse(standalonePackageBody, request.body ?? {});
    const settings = ctx.publishConfig.get();
    const platforms: PublishPlatform[] = body.platforms?.length
      ? body.platforms
      : ["bilibili", "douyin", "xhs", "channels"];
    const resolvedTitle = body.title.trim() || buildAutoEpisodeTitle(ctx);
    const pkg = buildPublishPackage({
      episode: body.episode ?? null,
      series: body.series,
      title: resolvedTitle,
      angle: body.angle,
      body: body.body,
      notes: body.notes,
      tags: body.tags,
      platforms,
      schedule: body.schedule ?? null,
      accountName: settings.name,
    });
    if (!ctx.config.demo && body.writeFiles !== false) {
      ctx.publishConfig.ensureRootDir();
    }
    const rootPathRaw = (settings.rootPath ?? "").trim();
    const rootPathExpanded = expandHome(rootPathRaw);
    const rootPathConfigured = Boolean(rootPathExpanded);
    const rootPathExists = rootPathConfigured && fs.existsSync(rootPathExpanded);
    const autoDateMatch = /^(\d{4}-\d{2}-\d{2})\s*#(\d+)$/.exec(resolvedTitle);
    const preferredDir =
      body.dirName ||
      (autoDateMatch
        ? `${autoDateMatch[1]}-${autoDateMatch[2]!.padStart(2, "0")}`
        : pkg.slug);
    const dirName = safePackageDirName(preferredDir, pkg.slug);
    const suggestedDir = rootPathConfigured
      ? resolveSafeChildDir(rootPathRaw, dirName)
      : "";

    if (body.mode === "preview") {
      return {
        ...pkg,
        dirName,
        suggestedDir,
        rootPathConfigured,
        rootPathExists,
      };
    }

    let episodeId = dirName;
    if (ctx.publishRepo.getEpisode(episodeId)) {
      episodeId = `${dirName}-${crypto.randomBytes(2).toString("hex")}`;
    }
    const finalPkg =
      episodeId === pkg.id
        ? pkg
        : {
            ...pkg,
            id: episodeId,
            publishJson: { ...pkg.publishJson, id: episodeId },
          };

    let targetDir = "";
    let filesWritten = false;
    if (body.writeFiles !== false && rootPathExists && !ctx.config.demo) {
      targetDir = resolveSafeChildDir(rootPathRaw, episodeId);
      writePublishPackageFiles(targetDir, finalPkg);
      filesWritten = true;
    }

    const episode = ctx.publishRepo.upsertEpisode({
      id: episodeId,
      episode: body.episode ?? null,
      name: resolvedTitle,
      dir: targetDir,
      schedule: finalPkg.schedule,
    });
    ctx.publishRepo.saveSnapshot(episode.id, finalPkg.publishJson, true);
    for (const platform of finalPkg.platforms) {
      ctx.publishRepo.setTask(episode.id, platform, "planned", "新建发布工程");
    }
    ctx.publishRepo.log(
      episode.id,
      "",
      "plan",
      filesWritten ? "新建发布工程并写入目录" : "新建发布工程（仅数据库快照）",
    );

    return reply.status(201).send({
      filesWritten,
      dir: targetDir,
      episode,
      tasks: ctx.publishRepo.getTasks(episode.id),
      ...finalPkg,
    });
  });

  app.post("/api/publish/episodes/:id/validate", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const episode = ctx.publishRepo.getEpisode(id);
    if (!episode) notFound(`publish episode not found: ${id}`);
    const settings = ctx.publishConfig.get();
    const rawDir = episode.dir.trim();
    const resolvedDir = rawDir
      ? path.isAbsolute(rawDir)
        ? rawDir
        : settings.rootPath
          ? path.resolve(expandHome(settings.rootPath), rawDir)
          : path.resolve(rawDir)
      : "";
    const hasDir = Boolean(resolvedDir && fs.existsSync(resolvedDir));
    const plugin = pluginInfo(settings);
    const hasBundle = Boolean(
      plugin.dir && fs.existsSync(path.join(plugin.dir, "lib", "bundle.js")),
    );
    if (
      hasDir &&
      hasBundle &&
      fs.existsSync(path.join(resolvedDir, "publish.json"))
    ) {
      const result = await validateProject(resolvedDir, settings);
      return {
        mode: "plugin" as const,
        ...result,
        pluginInstalled: true,
        hasDir: true,
      };
    }
    let project: Record<string, unknown> | null = null;
    if (hasDir && fs.existsSync(path.join(resolvedDir, "publish.json"))) {
      try {
        project = JSON.parse(
          fs.readFileSync(path.join(resolvedDir, "publish.json"), "utf8"),
        ) as Record<string, unknown>;
      } catch {
        project = null;
      }
    }
    if (!project) {
      project = ctx.publishRepo.getSnapshot(id)?.project ?? null;
    }
    return offlineValidateEpisode(
      { id: episode.id, name: episode.name, dir: resolvedDir },
      project,
      hasDir,
      Boolean(plugin.source),
    );
  });

  app.post("/api/publish/account-traffic", async (request) => {
    assertNotDemo(ctx);
    const body = parse(followerBody, request.body ?? {});
    const rows = await ctx.publishActions.collectAccountTraffic(body.skip);
    const touched = new Set<string>();
    for (const row of rows) {
      for (const m of row.matches ?? []) touched.add(m.episodeId);
    }
    for (const epId of touched) {
      syncLibraryItemOnPublished(ctx, epId);
    }
    return rows;
  });

  app.post("/api/publish/match-account-links", async () => {
    assertNotDemo(ctx);
    const grouped = new Map<
      string,
      Array<{ id?: string; title: string; url: string; publishedAt?: string | null }>
    >();
    const add = (
      platform: string,
      video: { id?: string; title: string; url: string; publishedAt?: string | null },
    ) => {
      if (!video.url || !video.title?.trim()) return;
      const list = grouped.get(platform) ?? [];
      list.push(video);
      grouped.set(platform, list);
    };
    for (const v of ctx.publishRepo.accountVideos({ limit: 500 })) {
      add(v.platform, {
        id: v.id,
        title: v.title,
        url: v.url,
        publishedAt: v.publishedAt,
      });
    }
    // Also include own-account posts stored in the intelligence posts table
    const ownRows = ctx.db
      .prepare(
        "SELECT platform, post_id, title, url, published_at FROM posts WHERE owner_type='own' AND url LIKE 'http%' ORDER BY published_at DESC LIMIT 500",
      )
      .all() as Array<{
      platform: string;
      post_id: string;
      title: string;
      url: string;
      published_at: string | null;
    }>;
    for (const r of ownRows) {
      add(r.platform, {
        id: r.post_id,
        title: r.title,
        url: r.url,
        publishedAt: r.published_at,
      });
    }
    const items = autoMatchAccountVideoLinks(
      ctx.publishRepo,
      [...grouped.entries()].map(([platform, videos]) => ({ platform, videos })),
    );
    for (const epId of new Set(items.map((m) => m.episodeId))) {
      syncLibraryItemOnPublished(ctx, epId);
    }
    return { matched: items.length, items };
  });

  app.post("/api/publish/followers", async (request) => {
    assertNotDemo(ctx);
    const body = parse(followerBody, request.body ?? {});
    return ctx.publishActions.collectFollowers(body.only, body.skip);
  });

  app.post("/api/publish/doctor", async (request) => {
    assertNotDemo(ctx);
    const body = parse(platformBody, request.body ?? {});
    return ctx.publishActions.checkPlatforms(body.platforms ?? []);
  });

  app.post("/api/publish/login", async (request) => {
    assertNotDemo(ctx);
    const body = parse(platformBody, request.body ?? {});
    await ctx.publishActions.openLogin(body.platforms ?? []);
    return { ok: true };
  });

  app.post("/api/publish/account-login", async (request) => {
    assertNotDemo(ctx);
    const body = parse(
      z.object({ id: z.string().min(1).max(80) }),
      request.body ?? {},
    );
    return ctx.publishActions.openAccountLogin(body.id);
  });

  app.post("/api/publish/plugin/open-store", async () => {
    assertNotDemo(ctx);
    return ctx.publishActions.openPluginStore();
  });

  app.post("/api/publish/plugin/use-builtin", async (request) => {
    assertNotDemo(ctx);
    assertJsonWrite(request, false);
    const builtin = workspacePluginInfo(REPO_ROOT);
    if (!builtin) {
      throw new HttpError(
        404,
        "未找到仓库内置插件目录（apps/extension），请先执行 pnpm --filter @maitian/extension build",
      );
    }
    const settings = ctx.publishConfig.update({
      plugin: "local",
      pluginDir: builtin.dir,
    });
    ctx.publishDaemon.notifyScheduleChange();
    return {
      ok: true,
      plugin: pluginInfo(settings),
      builtin,
      settings,
    };
  });

  app.post("/api/system/pick-path", async (request) => {
    assertNotDemo(ctx);
    assertJsonWrite(request, false);
    if (!isLoopbackRequest(request)) {
      throw new HttpError(
        403,
        "仅允许在本机浏览器中唤起系统文件选择窗口，远程访问请直接手动输入路径",
      );
    }
    const body = parse(
      z.object({
        mode: z.enum(["directory", "file"]).default("directory"),
        title: z.string().max(120).optional(),
        initialPath: z.string().max(500).optional(),
        filters: z
          .array(
            z.object({
              name: z.string().max(60),
              extensions: z.array(z.string().max(16)).max(20),
            }),
          )
          .max(10)
          .optional(),
      }),
      request.body ?? {},
    );
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    request.raw.once("aborted", onAbort);
    request.raw.once("close", () => {
      if (!request.raw.complete) controller.abort();
    });
    try {
      return await pickLocalPath({
        ...body,
        baseDir: REPO_ROOT,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof PathPickerBusyError) {
        throw new HttpError(409, error.message);
      }
      if (error instanceof PathPickerUnsupportedError) {
        throw new HttpError(501, error.message);
      }
      throw new HttpError(500, `打开系统选择窗口失败：${formatPickerError(error)}`);
    } finally {
      request.raw.removeListener("aborted", onAbort);
    }
  });

  app.post("/api/system/pick-path/cancel", async (request) => {
    assertNotDemo(ctx);
    if (!isLoopbackRequest(request)) {
      throw new HttpError(403, "仅允许本机操作");
    }
    return { cancelled: cancelActivePicker() };
  });

  app.post("/api/publish/notify-test", async (request, reply) => {
    assertNotDemo(ctx);
    const body = parse(
      z.object({ message: z.string().max(1000).optional() }),
      request.body ?? {},
    );
    const webhook = (ctx.publishConfig.get().feishuWebhook || "").trim();
    if (!webhook) {
      return reply.status(400).send({ ok: false, error: "尚未配置飞书 Webhook" });
    }
    const text = body.message?.trim() || "发布中控已接通 ✅";
    const result = await testFeishu(webhook, text);
    if (!result.ok) {
      return reply
        .status(502)
        .send({ ok: false, error: result.error || "飞书推送失败" });
    }
    return { ok: true, message: text };
  });

  app.get("/api/publish/reviews/weekly", async () => {
    return ctx.publishReviews.weekly();
  });

  app.post("/api/publish/reviews/weekly", async (request) => {
    const body = parse(
      z.object({ notify: z.boolean().optional() }),
      request.body ?? {},
    );
    const result = ctx.publishReviews.weekly();
    if (body.notify) {
      assertNotDemo(ctx);
      await notify(ctx.publishConfig.get(), result.text);
    }
    return result;
  });

  app.get("/api/publish/reviews/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const { days } = parse(
      z.object({ days: z.coerce.number().int().min(1).max(365).optional() }),
      request.query,
    );
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);
    const data = ctx.publishReviews.review(ep, days ?? 1, {
      nickOf: (target) => ctx.publishReviews.nickOf(target),
    });
    return { ...data, text: ctx.publishReviews.reviewText(data) };
  });

  app.post("/api/publish/reviews/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const body = parse(
      z.object({
        days: z.number().int().min(1).max(365).optional(),
        notify: z.boolean().optional(),
      }),
      request.body ?? {},
    );
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);
    const data = ctx.publishReviews.review(ep, body.days ?? 1, {
      nickOf: (target) => ctx.publishReviews.nickOf(target),
    });
    const text = ctx.publishReviews.reviewText(data);
    if (body.notify) {
      assertNotDemo(ctx);
      await notify(ctx.publishConfig.get(), text);
    }
    return { ...data, text };
  });

  app.post("/api/publish/integrations/feishu/test", async (request) => {
    assertNotDemo(ctx);
    const body = parse(feishuTestBody, request.body ?? {});
    const webhook =
      body.webhook?.trim() ||
      ctx.publishConfig.get().feishuWebhook ||
      "";
    const result = await testFeishu(webhook);
    ctx.publishRepo.setMeta(
      "integrations.feishu.lastTest",
      JSON.stringify({
        ...result,
        ts: new Date().toISOString(),
      }),
    );
    return result;
  });

  app.get("/api/publish/legacy/episodes/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const episode = ctx.publishLegacy.episode(id);
    if (!episode) notFound(`publish episode not found: ${id}`);
    return episode;
  });

  app.get("/api/publish/episodes/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const episode = ctx.publish.episode(id);
    if (!episode) notFound(`publish episode not found: ${id}`);
    return episode;
  });

  app.patch("/api/publish/episodes/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const existing = ctx.publishRepo.getEpisode(id);
    if (!existing) notFound(`publish episode not found: ${id}`);
    const patch = parse(episodePatchBody, request.body ?? {});
    const rawSchedule =
      patch.schedule === undefined
        ? existing.schedule
        : patch.schedule
          ? /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}$/.test(patch.schedule)
            ? `${patch.schedule.replace(/\s+/, "T")}:00+08:00`
            : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(patch.schedule)
              ? `${patch.schedule}:00+08:00`
              : patch.schedule
          : null;
    const nextDir = patch.dir === undefined ? existing.dir : patch.dir;
    const nextEpisode = ctx.publishRepo.upsertEpisode({
      id: existing.id,
      episode: patch.episode === undefined ? existing.episode : patch.episode,
      name: patch.name ?? existing.name,
      dir: nextDir,
      schedule: rawSchedule,
      libraryItemId: existing.libraryItemId,
    });
    const updateMeta = (project: Record<string, unknown>) => {
      project.name = nextEpisode.name;
      if (nextEpisode.episode) project.episode = nextEpisode.episode;
      else delete project.episode;
      if (nextEpisode.schedule) project.schedule = nextEpisode.schedule;
      else delete project.schedule;
      if (patch.series !== undefined) {
        if (patch.series) project.series = patch.series;
        else delete project.series;
      }
    };
    const snap = ctx.publishRepo.getSnapshot(id)?.project ?? null;
    if (snap && typeof snap === "object") {
      const clone = structuredClone(snap);
      updateMeta(clone);
      ctx.publishRepo.saveSnapshot(id, clone, true);
    }
    if (!ctx.config.demo && nextEpisode.dir) {
      const jsonPath = path.join(nextEpisode.dir, "publish.json");
      if (fs.existsSync(jsonPath)) {
        try {
          const disk = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as Record<string, unknown>;
          updateMeta(disk);
          fs.writeFileSync(jsonPath, `${JSON.stringify(disk, null, 2)}\n`, "utf8");
        } catch {
          // Ignore malformed publish.json
        }
      }
    }
    ctx.publishRepo.log(id, "", "edit", `更新工程信息：${nextEpisode.name}`);
    return nextEpisode;
  });

  app.get("/api/publish/episodes/:id/readiness", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const episode = ctx.publishRepo.getEpisode(id);
    if (!episode) notFound(`publish episode not found: ${id}`);
    return computeEpisodeReadiness(ctx, episode);
  });

  app.patch("/api/publish/episodes/:id/copy", async (request) => {
    const { id } = parse(episodeParams, request.params);
    let ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(200).optional(),
        schedule: z.string().trim().max(80).nullable().optional(),
        platforms: z
          .record(
            z.string().min(1).max(40),
            z.object({
              title: z.string().max(400).optional(),
              body: z.string().max(40000).optional(),
              tags: z.array(z.string().trim().max(60)).max(40).optional(),
              skip: z.boolean().optional(),
            }),
          )
          .optional(),
      }),
      request.body ?? {},
    );

    const rawSchedule =
      body.schedule === undefined
        ? ep.schedule
        : body.schedule
          ? /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}$/.test(body.schedule)
            ? `${body.schedule.replace(/\s+/, "T")}:00+08:00`
            : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.schedule)
              ? `${body.schedule}:00+08:00`
              : body.schedule
          : null;

    let targetDir = ep.dir?.trim() || "";
    if (!ctx.config.demo && !targetDir) {
      ctx.publishConfig.ensureRootDir();
      const rootRaw = (ctx.publishConfig.get().rootPath ?? "").trim();
      const rootExpanded = expandHome(rootRaw);
      if (rootExpanded && fs.existsSync(rootExpanded)) {
        targetDir = resolveSafeChildDir(rootRaw, ep.id);
        fs.mkdirSync(targetDir, { recursive: true });
      }
    }

    ep = ctx.publishRepo.upsertEpisode({
      id: ep.id,
      episode: ep.episode,
      name: body.name ?? ep.name,
      dir: targetDir || ep.dir,
      schedule: rawSchedule,
      libraryItemId: ep.libraryItemId,
    });

    const readBaseProject = (): Record<string, unknown> => {
      if (targetDir && fs.existsSync(path.join(targetDir, "publish.json"))) {
        try {
          return JSON.parse(
            fs.readFileSync(path.join(targetDir, "publish.json"), "utf8"),
          ) as Record<string, unknown>;
        } catch {
          // fallback to snapshot
        }
      }
      const snap = ctx.publishRepo.getSnapshot(id)?.project;
      if (snap && typeof snap === "object") return structuredClone(snap);
      return { id: ep.id, name: ep.name, platforms: {} };
    };

    const project = readBaseProject();
    project.name = ep.name;
    if (ep.schedule) project.schedule = ep.schedule;
    else delete project.schedule;

    const projPlatforms: Record<string, Record<string, unknown>> =
      project.platforms &&
      typeof project.platforms === "object" &&
      !Array.isArray(project.platforms)
        ? (project.platforms as Record<string, Record<string, unknown>>)
        : {};
    project.platforms = projPlatforms;

    const existingTasks = new Map(
      ctx.publishRepo.getTasks(id).map((t) => [t.platform, t]),
    );

    if (body.platforms) {
      for (const [platId, patch] of Object.entries(body.platforms)) {
        const rule = PLATFORM_COPY_RULES[platId];
        if (!rule) continue;
        const curr =
          projPlatforms[platId] &&
          typeof projPlatforms[platId] === "object" &&
          !Array.isArray(projPlatforms[platId])
            ? { ...projPlatforms[platId] }
            : {};

        if (patch.title !== undefined && rule.titleField) {
          curr[rule.titleField] = patch.title;
          if (rule.titleField === "shortTitle") {
            curr.title = patch.title;
          }
        }
        if (patch.body !== undefined) {
          curr[rule.bodyField] = patch.body;
          if (platId === "wechat") {
            curr.digest = patch.body.replace(/\s+/g, " ").trim().slice(0, 120);
          }
        }
        if (patch.tags !== undefined) {
          const cleanTags = patch.tags.map((t) => t.replace(/^#+/, "").trim()).filter(Boolean);
          curr.tags = cleanTags;
        }
        if (patch.skip !== undefined) {
          if (patch.skip) curr.skip = true;
          else delete curr.skip;
          const prevTask = existingTasks.get(platId);
          if (patch.skip) {
            if (prevTask && prevTask.state !== "published") {
              ctx.publishRepo.setTask(id, platId, "skipped", "已取消该平台发布");
            }
          } else if (!prevTask) {
            ctx.publishRepo.setTask(id, platId, "planned", "新增发布平台");
          } else if (prevTask.state === "skipped") {
            ctx.publishRepo.setTask(id, platId, "planned", "重新启用该平台");
          }
        }
        projPlatforms[platId] = curr;
      }
    }

    ctx.publishRepo.saveSnapshot(id, project, true);
    if (!ctx.config.demo && targetDir) {
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(
        path.join(targetDir, "publish.json"),
        `${JSON.stringify(project, null, 2)}\n`,
        "utf8",
      );
    }
    ctx.publishRepo.log(id, "", "edit", `更新发布文案与设置：${ep.name}`);
    return {
      episode: ctx.publishLegacy.episode(id),
      readiness: computeEpisodeReadiness(ctx, ep),
    };
  });

  app.post("/api/publish/episodes/:id/ai-copy", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);

    const body = parse(
      z.object({
        platform: z.string().trim().max(30).default("common"),
        topic: z.string().max(2000).optional().default(""),
        currentTitle: z.string().max(300).optional().default(""),
        currentBody: z.string().max(8000).optional().default(""),
        currentTags: z.array(z.string().max(40)).max(20).optional().default([]),
        style: z
          .enum(["balanced", "hook", "dry_goods", "story", "review", "casual"])
          .default("balanced"),
        personaId: z.string().max(80).optional(),
        count: z.number().int().min(3).max(8).default(6),
        excludeTitles: z.array(z.string().max(200)).max(24).optional().default([]),
      }),
      request.body ?? {},
    );

    const styleGuides: Record<string, { label: string; guide: string }> = {
      balanced: {
        label: "均衡推荐",
        guide: "6 个标题分别采用不同切入角度（痛点直击、数字承诺、反常识、结果展示、故事钩子、对比测评），自然像真人创作者口吻，避免浮夸营销词。",
      },
      hook: {
        label: "强钩子爆款",
        guide: "前 5 个字制造好奇心、信息差或强共鸣，适合信息流刷屏点击，但保持克制真实、不标题党。",
      },
      dry_goods: {
        label: "干货教程",
        guide: "突出具体方法、步骤数量、可复用模板与节省的时间成本，简介分点清晰。",
      },
      story: {
        label: "故事反转",
        guide: "从真实踩坑、经历或场景切入，带出情绪转折和解法，有代入感。",
      },
      review: {
        label: "专业测评",
        guide: "客观对比优缺点、实测结论与适用人群，建立专业信任感。",
      },
      casual: {
        label: "朋友聊天",
        guide: "像在社区跟同好随手分享，短句口语化、去 AI 味、零广告腔。",
      },
    };

    const platformKey = body.platform === "common" ? "common" : body.platform.toLowerCase();
    const rule = platformKey !== "common" ? PLATFORM_COPY_RULES[platformKey] : undefined;
    const platformLabel = rule ? rule.label : "多平台通用";
    const titleMax = rule?.titleMax ?? 30;
    const titleMin = rule?.titleMin ?? 0;
    const bodyMax = rule?.bodyMax ?? 800;
    const forbidAngle = Boolean(rule?.forbidAngleBrackets);
    const clip = (s: string, max: number) => {
      const cleaned = forbidAngle ? s.replace(/[<>]/g, "") : s;
      const chars = Array.from(cleaned.trim());
      return chars.length <= max ? cleaned.trim() : chars.slice(0, max).join("");
    };

    const epDir = resolveEpisodeDir(ctx, ep.dir);
    const media = epDir && fs.existsSync(epDir) ? listEpisodeMedia(epDir) : [];
    const mainVid = media.find((m) => m.kind === "video" && m.slot !== "instagram");
    const coverItem =
      (platformKey !== "common"
        ? media.find((m) => m.kind === "cover" && m.platform === platformKey)
        : undefined) ??
      media.find((m) => m.kind === "cover" && !m.platform) ??
      media.find((m) => m.kind === "cover");

    const persona =
      (body.personaId ? ctx.core.personas.get(body.personaId) : null) ??
      ctx.core.personas.list()[0] ??
      null;
    const linkedLib = ep.libraryItemId
      ? ctx.core.library.get(ep.libraryItemId)
      : null;

    const topicSeed =
      body.topic.trim() ||
      body.currentTitle.trim() ||
      ep.name.trim() ||
      (mainVid ? path.basename(mainVid.name, path.extname(mainVid.name)) : "") ||
      "效率工作流实测";

    const angles = [
      "痛点直击",
      "数字承诺",
      "反常识",
      "结果展示",
      "故事钩子",
      "对比测评",
      "清单模板",
      "避坑提醒",
    ];

    if (ctx.config.demo) {
      const uniqueExclude = new Set(body.excludeTitles.map((t) => t.trim()).filter(Boolean));
      const round = Math.floor(uniqueExclude.size / Math.max(body.count, 1));
      const cleanedSeed = topicSeed
        .replace(/^\d{4}-\d{2}-\d{2}\s*#\d+$/, "效率工具实测")
        .replace(/^用\s*/, "");
      const shortTopic = clip(cleanedSeed, 10) || "效率工具";
      const bank: Array<Array<{ text: string; angle: string; reason: string }>> = [
        [
          { text: `${shortTopic}别再瞎折腾，这招真省事`, angle: "痛点直击", reason: "直指反复试错痛点，降低点击犹豫" },
          { text: `3 步搞定${shortTopic}，效率翻倍`, angle: "数字承诺", reason: "明确步骤数，给观众清晰预期" },
          { text: `90% 的人做${shortTopic}都踩过这坑`, angle: "反常识", reason: "用常见误区制造信息差与好奇心" },
          { text: `实测一周${shortTopic}，缩到 5 分钟`, angle: "结果展示", reason: "先抛可量化结果，增强说服力" },
          { text: `差点放弃${shortTopic}，换思路就好了`, angle: "故事钩子", reason: "第一人称转折，适合信息流停留" },
          { text: `${shortTopic}实测：哪些真香哪些劝退`, angle: "对比测评", reason: "正反双视角，更有真实感与可信度" },
        ],
        [
          { text: `做完这期${shortTopic}，我彻底换方案`, angle: "故事钩子", reason: "情绪决策点切入，引发评论讨论" },
          { text: `${shortTopic}上手指南：看一条就够`, angle: "清单模板", reason: "强收藏属性，适合教程型观众" },
          { text: `同样做${shortTopic}，为啥别人快 3 倍`, angle: "反常识", reason: "对比提问勾起自我对照欲" },
          { text: `3 分钟讲透${shortTopic}最值钱细节`, angle: "数字承诺", reason: "低时间成本承诺，提升完播率" },
          { text: `${shortTopic}避坑：这 2 个雷别碰`, angle: "避坑提醒", reason: "损失厌恶心理，互动与转发率高" },
          { text: `真实用了一个月，聊聊${shortTopic}`, angle: "对比测评", reason: "长期使用视角，避开恰饭感" },
        ],
      ];
      const chosen = bank[round % bank.length]!.slice(0, body.count).map((item) => ({
        text: clip(item.text, titleMax),
        angle: item.angle,
        reason: item.reason,
      }));
      const demoBody = clip(
        [
          `这期结合真实使用场景，把「${shortTopic}」从头到尾跑了一遍。`,
          "",
          "重点拆解 3 件事：",
          `1. 为什么传统做法最容易卡壳，关键瓶颈在哪里`,
          `2. 我现在每天在用的精简流程与参数配置`,
          `3. 实测踩过的 2 个小坑，以及对应的替代方案`,
          "",
          `如果你也在折腾${shortTopic}，欢迎在评论区聊聊你现在的做法。`,
        ].join("\n"),
        bodyMax,
      );
      const baseTags = [
        ...new Set([
          ...body.currentTags,
          shortTopic.replace(/\s+/g, "").slice(0, 12),
          "效率工具",
          "工作流",
          "实测分享",
          "自媒体创作",
          persona?.vertical?.split(/[,，、/\s]+/)[0] || "",
        ].filter(Boolean)),
      ].slice(0, 6);
      return {
        model: "demo-local",
        platform: platformKey,
        platformLabel,
        style: body.style,
        usedCover: Boolean(coverItem),
        titles: chosen,
        body: demoBody,
        tags: baseTags,
      };
    }

    if (!ctx.agent.configured) {
      throw new HttpError(
        400,
        "尚未配置 AI 模型，请先前往「系统与集成 → AI 与外部服务」填写 API Key",
      );
    }

    const activeTasks = ctx.publishRepo
      .getTasks(ep.id)
      .filter((t) => t.state !== "skipped")
      .map((t) => PLATFORM_COPY_RULES[t.platform]?.label ?? t.platform);

    const images: Array<{ mimeType: string; data: string }> = [];
    if (coverItem && epDir) {
      const coverPath = resolveEpisodeMediaTarget(epDir, coverItem.rel);
      if (coverPath) {
        try {
          const st = fs.statSync(coverPath);
          const ext = path.extname(coverPath).toLowerCase();
          const mime = MEDIA_MIME[ext];
          if (st.size > 0 && st.size <= 4 * 1024 * 1024 && mime?.startsWith("image/")) {
            images.push({
              mimeType: mime,
              data: fs.readFileSync(coverPath).toString("base64"),
            });
          }
        } catch {
          // Ignore unreadable cover image and proceed text-only.
        }
      }
    }

    const styleMeta = styleGuides[body.style] ?? styleGuides.balanced!;
    const systemPrompt = [
      "你是资深中文自媒体内容编辑与标题策划。你写的标题和简介像真实创作者自己打出来的，克制、有信息量、有钩子、去 AI 味、绝不堆砌空洞形容词。",
      "必须严格输出单个合法 JSON 对象，不要包含 Markdown 代码块之外的多余解释。",
      'JSON 结构：{"titles":[{"text":"标题","angle":"4字角度标签","reason":"一句简短推荐理由"}],"body":"简介/正文文案","tags":["标签1","标签2","标签3","标签4","标签5"]}',
      `titles 数组必须恰好包含 ${body.count} 条互不重复、角度各异的候选标题。`,
      platformKey !== "common" && Boolean(rule) && !rule!.titleField
        ? `当前平台（${platformLabel}）是短帖/配文形式，titles 请给出 ${body.count} 条不同的「首句钩子/开篇金句」，每条 ≤ ${titleMax} 字；body 为完整配文，≤ ${bodyMax} 字。`
        : `每条标题必须严格 ≤ ${titleMax} 个字符${titleMin ? `且 ≥ ${titleMin} 个字符` : ""}；body 必须 ≤ ${bodyMax} 个字符。`,
      forbidAngle ? "严禁在标题或简介中出现 < 或 > 符号。" : "",
      "tags 返回 4-6 个精准、无 # 号的话题标签。",
    ]
      .filter(Boolean)
      .join("\n");

    const userParts = [
      `目标平台：${platformLabel}${platformKey === "common" && activeTasks.length ? `（计划发布到：${activeTasks.join("、")}，标题建议尽量精炼在 16-24 字以便兼顾小红书/抖音/视频号）` : ""}`,
      `风格要求：${styleMeta.label} — ${styleMeta.guide}`,
      `主题/补充要求：${topicSeed}`,
      body.currentTitle.trim() && body.currentTitle.trim() !== topicSeed
        ? `当前标题：${body.currentTitle.trim()}`
        : "",
      body.currentBody.trim() ? `当前正文/简介：\n${body.currentBody.trim().slice(0, 2000)}` : "",
      body.currentTags.length ? `已有标签：${body.currentTags.join("、")}` : "",
      mainVid ? `视频文件名：${mainVid.name}` : "",
      linkedLib?.body
        ? `关联内容库稿件参考：\n${linkedLib.body.slice(0, 1500)}`
        : "",
      persona
        ? `创作者画像：${persona.name}${persona.vertical ? `（赛道：${persona.vertical}）` : ""}${persona.tone ? `，语气：${persona.tone}` : ""}${persona.audience ? `，受众：${persona.audience}` : ""}`
        : "",
      body.excludeTitles.length
        ? `请避开以下已生成过的标题，给出全新的表达：\n- ${body.excludeTitles.slice(-12).join("\n- ")}`
        : "",
      images.length ? "已附上作品封面图，请结合画面信息让标题和封面形成互补（避免和封面文字逐字重复）。" : "",
    ].filter(Boolean);

    const completion = await ctx.agent.completePrompt({
      systemPrompt,
      userText: userParts.join("\n\n"),
      images: images.length ? images : undefined,
      allowTextFallback: true,
    });

    const parsed = extractJsonObject(completion.text) as {
      titles?: unknown;
      body?: unknown;
      tags?: unknown;
    } | null;
    if (!parsed) {
      throw new HttpError(502, "AI 返回格式异常，未能解析候选标题，请重试");
    }

    const rawTitles = Array.isArray(parsed.titles) ? parsed.titles : [];
    const seen = new Set<string>();
    const titles: Array<{ text: string; angle: string; reason: string }> = [];
    for (let i = 0; i < rawTitles.length; i += 1) {
      const entry = rawTitles[i];
      let text = "";
      let angle = angles[i % angles.length]!;
      let reason = "";
      if (typeof entry === "string") {
        text = entry;
      } else if (entry && typeof entry === "object") {
        const obj = entry as Record<string, unknown>;
        text = String(obj.text ?? obj.title ?? "").trim();
        if (typeof obj.angle === "string" && obj.angle.trim()) {
          angle = clip(obj.angle, 10);
        }
        if (typeof obj.reason === "string" && obj.reason.trim()) {
          reason = clip(obj.reason, 60);
        }
      }
      text = clip(text, titleMax);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      titles.push({ text, angle, reason });
      if (titles.length >= body.count) break;
    }

    if (!titles.length) {
      throw new HttpError(502, "AI 未生成有效候选标题，请补充主题描述后重试");
    }

    const generatedBody = clip(
      typeof parsed.body === "string" ? parsed.body : body.currentBody,
      bodyMax,
    );
    const rawTags = Array.isArray(parsed.tags) ? parsed.tags : [];
    const tags = [
      ...new Set(
        rawTags
          .map((t) => String(t ?? "").replace(/^#+/, "").trim())
          .filter((t) => t.length > 0 && t.length <= 24),
      ),
    ].slice(0, 8);

    return {
      model: completion.model,
      platform: platformKey,
      platformLabel,
      style: body.style,
      usedCover: completion.usedImages > 0,
      titles,
      body: generatedBody,
      tags,
    };
  });

  app.get("/api/publish/episodes/:id/media", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);
    const resolvedDir = resolveEpisodeDir(ctx, ep.dir);
    const hasDir = Boolean(resolvedDir && fs.existsSync(resolvedDir));
    if (!ctx.config.demo) {
      ctx.publishConfig.ensureRootDir();
    }
    const rootPathRaw = (ctx.publishConfig.get().rootPath ?? "").trim();
    const rootReady = Boolean(rootPathRaw && fs.existsSync(expandHome(rootPathRaw)));
    return {
      hasDir,
      dir: resolvedDir || ep.dir,
      rootReady,
      items: hasDir ? listEpisodeMedia(resolvedDir) : [],
    };
  });

  app.get("/api/publish/episodes/:id/media/file", async (request, reply) => {
    const { id } = parse(episodeParams, request.params);
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);
    const resolvedDir = resolveEpisodeDir(ctx, ep.dir);
    if (!resolvedDir || !fs.existsSync(resolvedDir)) {
      throw new HttpError(404, "素材目录不存在");
    }
    const rel = String((request.query as { rel?: string })?.rel ?? "").trim();
    if (!rel) throw new HttpError(400, "缺少 rel 文件路径");
    const target = resolveEpisodeMediaTarget(resolvedDir, rel);
    if (!target) {
      throw new HttpError(404, "素材文件不存在");
    }
    const ext = path.extname(target).toLowerCase();
    const mime = MEDIA_MIME[ext];
    if (!mime) {
      throw new HttpError(403, "不支持预览该文件类型");
    }
    const stat = fs.statSync(target);
    const total = stat.size;
    reply.header("accept-ranges", "bytes");
    reply.header("cache-control", "no-cache");
    reply.header("content-disposition", "inline");
    reply.header("x-content-type-options", "nosniff");
    const rangeHeader = request.headers.range;
    if (typeof rangeHeader === "string" && rangeHeader.trim()) {
      const parsedRange = parseMediaByteRange(rangeHeader, total);
      if (parsedRange === "invalid") {
        return reply
          .code(416)
          .header("content-range", `bytes */${total}`)
          .send();
      }
      const { start, end } = parsedRange;
      const chunkSize = end - start + 1;
      const stream = fs.createReadStream(target, { start, end });
      const cleanup = () => {
        if (!stream.destroyed) stream.destroy();
      };
      request.raw.once("close", cleanup);
      reply.raw.once("close", cleanup);
      return reply
        .code(206)
        .type(mime)
        .header("content-range", `bytes ${start}-${end}/${total}`)
        .header("content-length", String(chunkSize))
        .send(stream);
    }
    const stream = fs.createReadStream(target);
    const cleanup = () => {
      if (!stream.destroyed) stream.destroy();
    };
    request.raw.once("close", cleanup);
    reply.raw.once("close", cleanup);
    return reply
      .type(mime)
      .header("content-length", String(total))
      .send(stream);
  });

  app.post("/api/publish/episodes/:id/media/link", async (request, reply) => {
    assertNotDemo(ctx);
    assertJsonWrite(request, false);
    if (!isLoopbackRequest(request)) {
      throw new HttpError(
        403,
        "仅允许在本机浏览器中零拷贝关联本地文件，远程访问请使用浏览器上传",
      );
    }
    const { id } = parse(episodeParams, request.params);
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);

    const body = parse(
      z.object({
        path: z.string().min(1).max(1000),
        kind: z.enum(["video", "video_ig", "subtitle", "cover"]).default("video"),
        slot: z.string().max(40).default("4x3"),
        platform: z.string().max(30).optional(),
      }),
      request.body ?? {},
    );
    const expanded = expandHome(body.path.trim());
    if (!path.isAbsolute(expanded)) {
      throw new HttpError(400, "请提供本机文件的完整绝对路径");
    }
    const src = path.resolve(expanded);
    let srcStat: fs.BigIntStats;
    try {
      srcStat = fs.statSync(src, { bigint: true });
    } catch {
      throw new HttpError(404, `找不到本地文件：${src}`);
    }
    if (!srcStat.isFile()) {
      throw new HttpError(400, "所选路径不是有效文件");
    }

    const parsedSlot =
      body.kind === "cover"
        ? parseCoverSlotInput(body.slot, body.platform)
        : { slot: body.slot.toLowerCase(), platform: undefined };
    const targetDir = ensureEpisodeDirForMedia(ctx, ep);
    const relPath = computeCanonicalMediaRel(
      body.kind,
      parsedSlot.slot,
      path.basename(src),
      targetDir,
      parsedSlot.platform,
    );
    const dest = insideEpisodeDir(targetDir, relPath);
    const refs = readMediaRefs(targetDir);
    clearPreviousSlotFiles(
      targetDir,
      body.kind,
      parsedSlot.slot,
      relPath,
      refs,
      parsedSlot.platform,
    );

    let mode: Exclude<EpisodeMediaMode, "copy"> = "hardlink";
    let alreadySame = false;
    try {
      const destStat = fs.statSync(dest, { bigint: true });
      if (destStat.dev === srcStat.dev && destStat.ino === srcStat.ino) {
        alreadySame = true;
      }
    } catch {
      // Destination does not exist yet.
    }

    if (!alreadySame) {
      try {
        fs.lstatSync(dest);
        fs.unlinkSync(dest);
      } catch {
        // Not present.
      }
      try {
        fs.linkSync(src, dest);
        mode = "hardlink";
      } catch {
        // Cross-drive (EXDEV) or FS without hardlinks: try symlink, else direct reference (still zero-copy!).
        try {
          fs.symlinkSync(src, dest, "file");
          mode = "symlink";
        } catch {
          mode = "reference";
        }
      }
    }

    refs[normalizeRelKey(relPath)] = {
      path: src,
      mode,
      linkedAt: new Date().toISOString(),
    };
    writeMediaRefs(targetDir, refs);

    const items = syncProjectMediaFromDisk(ctx, ep.id, targetDir);
    ctx.publishRepo.log(
      ep.id,
      parsedSlot.platform ?? "",
      "media",
      `零拷贝关联（${mode}）：${relPath} -> ${src}`,
    );
    return reply.status(201).send({
      linked: relPath,
      mode,
      sourcePath: src,
      dir: targetDir,
      items,
    });
  });

  app.post("/api/publish/episodes/:id/media", async (request, reply) => {
    assertNotDemo(ctx);
    const { id } = parse(episodeParams, request.params);
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);
    const query = request.query as { kind?: string; slot?: string; platform?: string };
    const kind = (query.kind || "cover").toLowerCase();
    if (!["video", "video_ig", "subtitle", "cover"].includes(kind)) {
      throw new HttpError(400, "不支持的素材类型（仅支持 video / video_ig / subtitle / cover）");
    }

    const targetDir = ensureEpisodeDirForMedia(ctx, ep);
    const typedKind = kind as "video" | "video_ig" | "subtitle" | "cover";
    const parsedSlot =
      typedKind === "cover"
        ? parseCoverSlotInput(query.slot || "4x3", query.platform)
        : { slot: (query.slot || "main").toLowerCase(), platform: undefined };
    const part = await request.file();
    if (!part) throw new HttpError(400, "请选择要上传的文件");
    let relPath = "";
    try {
      relPath = computeCanonicalMediaRel(
        typedKind,
        parsedSlot.slot,
        part.filename || "",
        targetDir,
        parsedSlot.platform,
      );
    } catch (error) {
      part.file.resume();
      throw error;
    }

    const refs = readMediaRefs(targetDir);
    clearPreviousSlotFiles(
      targetDir,
      typedKind,
      parsedSlot.slot,
      relPath,
      refs,
      parsedSlot.platform,
    );
    delete refs[normalizeRelKey(relPath)];

    const dest = insideEpisodeDir(targetDir, relPath);
    const tmp = `${dest}.uploading-${crypto.randomBytes(4).toString("hex")}`;
    try {
      await pipeline(part.file, fs.createWriteStream(tmp));
      fs.renameSync(tmp, dest);
    } catch (error) {
      fs.rmSync(tmp, { force: true });
      throw error;
    }
    writeMediaRefs(targetDir, refs);

    const items = syncProjectMediaFromDisk(ctx, ep.id, targetDir);
    ctx.publishRepo.log(ep.id, parsedSlot.platform ?? "", "media", `上传素材：${relPath}`);
    return reply.status(201).send({
      uploaded: relPath,
      dir: targetDir,
      items,
    });
  });

  app.delete("/api/publish/episodes/:id/media", async (request) => {
    assertNotDemo(ctx);
    const { id } = parse(episodeParams, request.params);
    const ep = ctx.publishRepo.getEpisode(id);
    if (!ep) notFound(`publish episode not found: ${id}`);
    const resolvedDir = resolveEpisodeDir(ctx, ep.dir);
    if (!resolvedDir || !fs.existsSync(resolvedDir)) {
      throw new HttpError(404, "工程目录不存在");
    }
    const rel = String((request.query as { rel?: string })?.rel ?? "").trim();
    if (!rel) throw new HttpError(400, "缺少 rel 文件路径");
    const norm = normalizeRelKey(rel);
    const target = insideEpisodeDir(resolvedDir, norm);
    let removed = false;
    try {
      const lstat = fs.lstatSync(target);
      if (lstat.isFile() || lstat.isSymbolicLink()) {
        // Removing a hardlink or symlink inside ep.dir never deletes the user's original source file.
        fs.unlinkSync(target);
        removed = true;
      }
    } catch {
      // File may be a zero-copy external reference with no entry inside ep.dir.
    }
    const refs = readMediaRefs(resolvedDir);
    if (refs[norm]) {
      delete refs[norm];
      writeMediaRefs(resolvedDir, refs);
      removed = true;
    }
    if (!removed) {
      throw new HttpError(404, "素材文件不存在");
    }
    const items = syncProjectMediaFromDisk(ctx, ep.id, resolvedDir);
    ctx.publishRepo.log(ep.id, "", "media", `移除素材关联：${norm}`);
    return { deleted: true, rel: norm, items };
  });

  app.delete("/api/publish/episodes/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    if (!ctx.publishRepo.deleteEpisode(id))
      notFound(`publish episode not found: ${id}`);
    ctx.core.library.clearEpisodeLink(id);
    return { deleted: true, id };
  });

  app.get("/api/publish/episodes/:id/archive-notes", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const { id } = parse(episodeParams, request.params);
    return ctx.publishArchiveNotes.read(id);
  });

  app.post(
    "/api/publish/episodes/:id/archive-notes",
    { bodyLimit: 64 * 1024 },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      assertJsonWrite(request, true);
      const { id } = parse(episodeParams, request.params);
      return ctx.publishArchiveNotes.save(id, request.body);
    },
  );

  app.get("/api/publish/schedules", async () => {
    return ctx.publishConfig.getSchedules();
  });

  app.post(
    "/api/publish/schedules",
    { bodyLimit: 64 * 1024 },
    async (request) => {
      assertJsonWrite(request, false);
      const body = request.body as Record<string, unknown> | null;
      if (!body || typeof body !== "object" || Array.isArray(body) || !body.schedules) {
        throw new HttpError(400, "请填写自动调度时间");
      }
      const saved = ctx.publishConfig.saveSchedules(
        body.schedules,
        body.expectedSchedules,
      );
      ctx.publishDaemon.notifyScheduleChange();
      return saved;
    },
  );

  app.post("/api/publish/episodes", async (request, reply) => {
    const input = parse(createBody, request.body);
    if (input.libraryItemId) {
      const item = ctx.core.library.get(input.libraryItemId);
      if (!item) notFound(`library item not found: ${input.libraryItemId}`);
      const existing = ctx.publishRepo.episodeByLibraryItem(item.id);
      if (existing) {
        if (item.episodeId !== existing.id) {
          ctx.core.library.update(item.id, { episodeId: existing.id });
        }
        const view = ctx.publish.episode(existing.id);
        if (view) return reply.status(200).send(view);
      }
    }
    const created = ctx.publish.createEpisode({
      id: input.id,
      episode: input.episode,
      name: input.name,
      dir: input.dir,
      schedule: input.schedule,
      libraryItemId: input.libraryItemId,
    });
    if (input.libraryItemId) {
      ctx.core.library.update(input.libraryItemId, {
        episodeId: created.episode.id,
      });
    }
    return reply.status(201).send(created);
  });

  app.patch(
    "/api/publish/episodes/:id/tasks/:platform",
    async (request) => {
      const { id, platform } = parse(taskParams, request.params);
      if (!ctx.publishRepo.getEpisode(id))
        notFound(`publish episode not found: ${id}`);
      const body = parse(taskBody, request.body);
      const task = ctx.publish.setTask(id, platform, body.state, body.detail, {
        url: body.url,
        tabId: body.tabId,
        publishedAt: body.publishedAt,
        publishedTitle: body.publishedTitle,
      });
      if (!task) notFound(`publish task not found: ${id}/${platform}`);
      if (body.state === "published") {
        syncLibraryItemOnPublished(ctx, id);
      }
      return task;
    },
  );

  app.get(
    "/api/personas/:personaId/library/:id/publish-status",
    async (request) => {
      const { personaId, id } = parse(libraryItemParams, request.params);
      const item = ctx.core.library.get(id);
      if (!item || item.personaId !== personaId)
        throw new HttpError(404, "内容不存在或不属于当前画像");
      const episode =
        ctx.publishRepo.episodeByLibraryItem(item.id) ??
        (item.episodeId ? ctx.publishRepo.getEpisode(item.episodeId) : null);
      if (!episode) {
        return { linked: false, episode: null, tasks: [] };
      }
      return {
        linked: true,
        episode,
        tasks: ctx.publishRepo.getTasks(episode.id),
      };
    },
  );

  app.post(
    "/api/personas/:personaId/library/:id/publish-package",
    async (request, reply) => {
      const { personaId, id } = parse(libraryItemParams, request.params);
      const item = ctx.core.library.get(id);
      if (!item || item.personaId !== personaId)
        throw new HttpError(404, "内容不存在或不属于当前画像");
      const body = parse(publishPackageBody, request.body ?? {});
      const settings = ctx.publishConfig.get();
      const persona = ctx.core.personas.get(personaId);
      const platforms = body.platforms ?? defaultPlatformsForItem(item);

      const pkg = buildPublishPackage({
        libraryItemId: item.id,
        episode: body.episode ?? null,
        series: body.series,
        title: item.title || `内容-${item.id}`,
        angle: item.angle,
        body: item.body,
        notes: item.notes,
        tags: item.tags,
        platforms,
        schedule: body.schedule ?? null,
        accountName: persona?.name ?? settings.name,
      });

      if (!ctx.config.demo && body.writeFiles !== false) {
        ctx.publishConfig.ensureRootDir();
      }
      const rootPathRaw = (settings.rootPath ?? "").trim();
      const rootPathExpanded = expandHome(rootPathRaw);
      const rootPathConfigured = Boolean(rootPathExpanded);
      const dirName = safePackageDirName(body.dirName || pkg.slug, pkg.slug);
      const suggestedDir = rootPathConfigured
        ? resolveSafeChildDir(rootPathRaw, dirName)
        : "";
      const existing = ctx.publishRepo.episodeByLibraryItem(item.id);

      if (body.mode === "preview") {
        return {
          ...pkg,
          dirName,
          suggestedDir,
          rootPathConfigured,
          existingEpisode: existing
            ? {
                episode: existing,
                tasks: ctx.publishRepo.getTasks(existing.id),
              }
            : null,
        };
      }

      if (existing) {
        if (body.forceUpdate) {
          const syncedPkg = {
            ...pkg,
            id: existing.id,
            publishJson: { ...pkg.publishJson, id: existing.id },
          };
          let filesWritten = false;
          let targetDir = existing.dir?.trim() || "";
          const shouldWrite =
            body.writeFiles !== false &&
            !ctx.config.demo &&
            (Boolean(targetDir && fs.existsSync(targetDir)) ||
              (rootPathConfigured && fs.existsSync(rootPathExpanded)));
          if (shouldWrite) {
            if (!targetDir) {
              targetDir = resolveSafeChildDir(rootPathRaw, existing.id);
            }
            writePublishPackageFiles(targetDir, syncedPkg);
            filesWritten = true;
          }
          // Merge preserved media & skip metadata from existing disk or snapshot
          let nextSnap: Record<string, unknown> = { ...syncedPkg.publishJson };
          if (filesWritten && fs.existsSync(path.join(targetDir, "publish.json"))) {
            try {
              nextSnap = JSON.parse(
                fs.readFileSync(path.join(targetDir, "publish.json"), "utf8"),
              ) as Record<string, unknown>;
            } catch {
              // Keep syncedPkg.publishJson
            }
          } else {
            const prevProject = ctx.publishRepo.getSnapshot(existing.id)?.project ?? null;
            if (prevProject && typeof prevProject === "object") {
              const prevCovers = prevProject.covers;
              nextSnap = {
                ...nextSnap,
                ...(prevProject.video ? { video: prevProject.video } : {}),
                ...(prevProject.subtitle ? { subtitle: prevProject.subtitle } : {}),
                ...(prevProject.durationSec != null ? { durationSec: prevProject.durationSec } : {}),
                ...(prevCovers &&
                typeof prevCovers === "object" &&
                !Array.isArray(prevCovers) &&
                Object.keys(prevCovers as Record<string, unknown>).length
                  ? { covers: prevCovers }
                  : {}),
              };
            }
          }
          const updatedEp = ctx.publishRepo.upsertEpisode({
            id: existing.id,
            episode: body.episode === undefined ? existing.episode : body.episode,
            name: item.title || existing.name,
            dir: targetDir || existing.dir,
            schedule: body.schedule === undefined ? existing.schedule : syncedPkg.schedule,
            libraryItemId: item.id,
          });
          ctx.publishRepo.saveSnapshot(existing.id, nextSnap, true);
          const currentTasks = new Set(
            ctx.publishRepo.getTasks(existing.id).map((t) => t.platform),
          );
          for (const platform of syncedPkg.platforms) {
            if (!currentTasks.has(platform)) {
              ctx.publishRepo.setTask(existing.id, platform, "planned", "从内容库同步新增");
            }
          }
          ctx.publishRepo.log(
            existing.id,
            "",
            "plan",
            filesWritten
              ? `从内容库 #${item.id} 同步最新稿件并更新工程文件`
              : `从内容库 #${item.id} 同步最新稿件快照`,
          );
          const updatedItem = ctx.core.library.update(
            item.id,
            {
              episodeId: existing.id,
              targetPlatforms: syncedPkg.platforms,
            },
            { source: "publish-sync" },
          );
          return reply.status(200).send({
            existed: true,
            updated: true,
            filesWritten,
            dir: updatedEp.dir,
            episode: updatedEp,
            tasks: ctx.publishRepo.getTasks(existing.id),
            item: updatedItem,
            ...syncedPkg,
          });
        }
        if (item.episodeId !== existing.id) {
          ctx.core.library.update(
            item.id,
            { episodeId: existing.id },
            { source: "publish-link" },
          );
        }
        return reply.status(200).send({
          existed: true,
          updated: false,
          filesWritten: false,
          dir: existing.dir,
          episode: existing,
          tasks: ctx.publishRepo.getTasks(existing.id),
          ...pkg,
        });
      }

      // Pick a unique episode id when a same-name slug already exists.
      let episodeId = dirName;
      if (ctx.publishRepo.getEpisode(episodeId)) {
        episodeId = `${dirName}-lib-${item.id}`;
      }
      if (ctx.publishRepo.getEpisode(episodeId)) {
        episodeId = `${dirName}-${crypto.randomBytes(2).toString("hex")}`;
      }
      const finalPkg =
        episodeId === pkg.id
          ? pkg
          : {
              ...pkg,
              id: episodeId,
              publishJson: { ...pkg.publishJson, id: episodeId },
            };

      let targetDir = "";
      let filesWritten = false;
      const shouldWrite =
        body.writeFiles !== false &&
        rootPathConfigured &&
        !ctx.config.demo &&
        fs.existsSync(rootPathExpanded);
      if (shouldWrite) {
        targetDir = resolveSafeChildDir(rootPathRaw, episodeId);
        writePublishPackageFiles(targetDir, finalPkg);
        filesWritten = true;
      }

      const episode = ctx.publishRepo.upsertEpisode({
        id: episodeId,
        episode: body.episode ?? null,
        name: item.title || `内容-${item.id}`,
        dir: targetDir,
        schedule: finalPkg.schedule,
        libraryItemId: item.id,
      });
      ctx.publishRepo.saveSnapshot(episode.id, finalPkg.publishJson, true);
      for (const platform of finalPkg.platforms) {
        ctx.publishRepo.setTask(episode.id, platform, "planned", "从内容库生成");
      }
      ctx.publishRepo.log(
        episode.id,
        "",
        "plan",
        filesWritten
          ? `由内容库 #${item.id} 生成并写入工程目录`
          : `由内容库 #${item.id} 生成发布工程`,
      );
      const updatedItem = ctx.core.library.update(
        item.id,
        {
          episodeId: episode.id,
          targetPlatforms: finalPkg.platforms,
        },
        { source: "publish-plan" },
      );

      return reply.status(201).send({
        existed: false,
        filesWritten,
        dir: targetDir,
        episode,
        tasks: ctx.publishRepo.getTasks(episode.id),
        item: updatedItem,
        ...finalPkg,
      });
    },
  );

  app.get("/api/publish/settings", async () => ({
    settings: ctx.publishConfig.get(),
    configured: ctx.publishConfig.isConfigured(),
  }));

  app.put("/api/publish/settings", async (request) => {
    const patch = parse(settingsBody, request.body);
    const settings = ctx.publishConfig.update(patch);
    ctx.publishDaemon.notifyScheduleChange();
    return { settings };
  });

  app.get("/api/publish/autostart", async () => {
    return queryAutostartStatus();
  });

  app.post("/api/publish/autostart", async (request) => {
    assertNotDemo(ctx);
    const body = parse(
      z.object({ enabled: z.boolean() }),
      request.body ?? {},
    );
    if (process.platform === "win32") {
      const scriptPath = path.join(REPO_ROOT, "scripts", "install-windows-autostart.ps1");
      if (!fs.existsSync(scriptPath)) {
        throw new HttpError(404, "未找到 scripts/install-windows-autostart.ps1");
      }
      const args = [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        ...(body.enabled ? [] : ["-Uninstall"]),
      ];
      try {
        const { stdout, stderr } = await execFileAsync("powershell.exe", args, {
          cwd: REPO_ROOT,
          timeout: 20000,
          windowsHide: true,
        });
        const status = await queryAutostartStatus(true);
        return {
          ...status,
          ok: true,
          output: (stdout || stderr || "").trim(),
        };
      } catch (error) {
        const msg =
          (error as { stderr?: string; stdout?: string; message?: string })?.stderr?.trim() ||
          (error as { stdout?: string; message?: string })?.stdout?.trim() ||
          (error instanceof Error ? error.message : String(error));
        throw new HttpError(500, `执行开机自启脚本失败：${msg}`);
      }
    }
    if (process.platform === "darwin") {
      const scriptPath = path.join(REPO_ROOT, "scripts", "install-launchd.sh");
      if (!fs.existsSync(scriptPath)) {
        throw new HttpError(404, "未找到 scripts/install-launchd.sh");
      }
      const args = body.enabled ? [scriptPath] : [scriptPath, "--uninstall"];
      try {
        const { stdout, stderr } = await execFileAsync("bash", args, {
          cwd: REPO_ROOT,
          timeout: 20000,
        });
        const status = await queryAutostartStatus(true);
        return {
          ...status,
          ok: true,
          output: (stdout || stderr || "").trim(),
        };
      } catch (error) {
        const msg =
          (error as { stderr?: string; message?: string })?.stderr?.trim() ||
          (error instanceof Error ? error.message : String(error));
        throw new HttpError(500, `执行 launchd 脚本失败：${msg}`);
      }
    }
    throw new HttpError(400, `当前系统（${process.platform}）暂不支持一键配置开机自启`);
  });

  app.get("/api/system/runtime-config", async () => {
    return ctx.runtimeConfig.getView();
  });

  app.patch("/api/system/runtime-config", async (request) => {
    assertNotDemo(ctx);
    assertJsonWrite(request, false);
    const patch = parse(runtimeConfigPatchBody, request.body ?? {});
    return ctx.runtimeConfig.update(patch);
  });
}
