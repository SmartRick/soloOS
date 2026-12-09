import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PublishEpisode, PublishRepository } from "@maitian/db";

const MAX_PROJECT_BYTES = 1024 * 1024;
const LIMITS = {
  title: 200,
  body: 3000,
  tags: 300,
  notes: 3000,
  series: 120,
} as const;

// eslint-disable-next-line no-control-regex
const SINGLE_LINE_CTRL = /[\x00-\x1f]/;
// eslint-disable-next-line no-control-regex
const MULTI_LINE_CTRL = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;

const PLATFORM_NAMES: Record<string, string> = {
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

export interface ArchiveNotesPlatform {
  id: string;
  name: string;
  original: {
    title: string;
    body: string;
    tags: string;
  };
  edits: {
    title?: string;
    body?: string;
    tags?: string;
  };
}

export interface ArchiveNotesView {
  source: "snapshot" | "project" | "record";
  defaults: {
    series: string;
    episode: number | null;
    notes: string;
  };
  series: string;
  episode: number | null;
  notes: string;
  platforms: ArchiveNotesPlatform[];
  revision: string;
}

export class ArchiveNotesError extends Error {
  constructor(
    readonly statusCode: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "ArchiveNotesError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function validText(
  value: unknown,
  max: number,
  multiline: boolean,
): value is string {
  if (typeof value !== "string" || value.length > max) return false;
  return multiline
    ? !MULTI_LINE_CTRL.test(value)
    : !SINGLE_LINE_CTRL.test(value);
}

interface StoredEdits {
  series?: string;
  episode?: number | null;
  notes?: string;
  platforms?: Record<string, { title?: string; body?: string; tags?: string }>;
}

function parseSaved(raw: string | null): StoredEdits {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isPlainObject(parsed) ? (parsed as StoredEdits) : {};
  } catch {
    return {};
  }
}

export class PublishArchiveNotesService {
  constructor(private readonly repo: PublishRepository) {}

  private sourceFor(episode: PublishEpisode): {
    project: Record<string, any> | null;
    source: "snapshot" | "project" | "record";
  } {
    const snap = this.repo.getSnapshotRaw(episode.id);
    if (snap?.json) {
      try {
        const parsed = JSON.parse(snap.json) as unknown;
        if (isPlainObject(parsed)) {
          return { project: parsed, source: "snapshot" };
        }
      } catch {
        // Fall through to project file when snapshot JSON is corrupted.
      }
    }
    if (episode.dir) {
      try {
        const file = path.join(episode.dir, "publish.json");
        const stat = fs.lstatSync(file);
        if (stat.isFile() && stat.size <= MAX_PROJECT_BYTES) {
          const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
          if (isPlainObject(parsed) && parsed.id === episode.id) {
            return { project: parsed, source: "project" };
          }
        }
      } catch {
        // Fall through to record-only defaults.
      }
    }
    return { project: null, source: "record" };
  }

  read(episodeId: string): ArchiveNotesView {
    const episode = this.repo.getEpisode(episodeId);
    if (!episode) throw new ArchiveNotesError(404, "没有这一期");
    const { project, source } = this.sourceFor(episode);
    const saved = parseSaved(this.repo.getArchiveNotes(episodeId));
    const defaults = {
      series: typeof project?.series === "string" ? project.series : "",
      episode: positive(project?.episode)
        ? project.episode
        : positive(episode.episode)
          ? episode.episode
          : null,
      notes: "",
    };
    const tasks = this.repo
      .getTasks(episodeId)
      .filter((task) =>
        Object.prototype.hasOwnProperty.call(PLATFORM_NAMES, task.platform),
      );
    const platforms: ArchiveNotesPlatform[] = tasks.map((task) => {
      const p = (project?.platforms?.[task.platform] ?? {}) as Record<
        string,
        unknown
      >;
      const rawTags = p.tags ?? p.topics;
      const savedPlatform = saved.platforms?.[task.platform];
      const edits: ArchiveNotesPlatform["edits"] = {};
      if (savedPlatform && typeof savedPlatform === "object") {
        if (typeof savedPlatform.title === "string")
          edits.title = savedPlatform.title;
        if (typeof savedPlatform.body === "string")
          edits.body = savedPlatform.body;
        if (typeof savedPlatform.tags === "string")
          edits.tags = savedPlatform.tags;
      }
      return {
        id: task.platform,
        name: PLATFORM_NAMES[task.platform]!,
        original: {
          title: String(
            p.title ?? p.shortTitle ?? task.publishedTitle ?? "",
          ),
          body: String(
            p.desc ??
              p.body ??
              p.text ??
              p.caption ??
              p.description ??
              p.digest ??
              "",
          ),
          tags: Array.isArray(rawTags)
            ? rawTags.map(String).join("、")
            : "",
        },
        edits,
      };
    });
    const view = {
      source,
      defaults,
      series: saved.series ?? defaults.series,
      episode: Object.prototype.hasOwnProperty.call(saved, "episode")
        ? (saved.episode ?? null)
        : defaults.episode,
      notes: saved.notes ?? "",
      platforms,
    };
    const revision = createHash("sha256")
      .update(JSON.stringify([episodeId, view, saved]))
      .digest("hex");
    return { ...view, revision };
  }

  save(episodeId: string, request: unknown): ArchiveNotesView {
    if (!isPlainObject(request)) {
      throw new ArchiveNotesError(400, "档案格式不正确");
    }
    const topKeys = Object.keys(request);
    if (
      topKeys.some((key) => key !== "revision" && key !== "changes") ||
      typeof request.revision !== "string" ||
      !isPlainObject(request.changes)
    ) {
      throw new ArchiveNotesError(400, "档案格式不正确");
    }
    const changes = request.changes;
    const allowedChangeKeys = new Set([
      "series",
      "episode",
      "notes",
      "platforms",
    ]);
    if (Object.keys(changes).some((key) => !allowedChangeKeys.has(key))) {
      throw new ArchiveNotesError(400, "档案格式不正确");
    }

    return this.repo.runImmediate(() => {
      const current = this.read(episodeId);
      if (request.revision !== current.revision) {
        throw new ArchiveNotesError(409, "档案已变化，请刷新后重试");
      }
      const next: StoredEdits = parseSaved(this.repo.getArchiveNotes(episodeId));
      if (Object.prototype.hasOwnProperty.call(changes, "series")) {
        if (!validText(changes.series, LIMITS.series, false)) {
          throw new ArchiveNotesError(400, "系列或备注格式不正确");
        }
        next.series = changes.series;
      }
      if (Object.prototype.hasOwnProperty.call(changes, "notes")) {
        if (!validText(changes.notes, LIMITS.notes, true)) {
          throw new ArchiveNotesError(400, "系列或备注格式不正确");
        }
        next.notes = changes.notes;
      }
      if (Object.prototype.hasOwnProperty.call(changes, "episode")) {
        if (changes.episode !== null && !positive(changes.episode)) {
          throw new ArchiveNotesError(400, "期数须为空或正整数");
        }
        next.episode = changes.episode;
      }
      if (Object.prototype.hasOwnProperty.call(changes, "platforms")) {
        if (!isPlainObject(changes.platforms)) {
          throw new ArchiveNotesError(400, "文案格式不正确");
        }
        const allowedPlatforms = new Set(current.platforms.map((p) => p.id));
        const nextPlatforms: NonNullable<StoredEdits["platforms"]> = {
          ...(next.platforms ?? {}),
        };
        for (const [platformId, patch] of Object.entries(changes.platforms)) {
          if (!allowedPlatforms.has(platformId)) {
            throw new ArchiveNotesError(400, "未知平台");
          }
          if (!isPlainObject(patch)) {
            throw new ArchiveNotesError(400, "文案格式不正确");
          }
          const copy = { ...(nextPlatforms[platformId] ?? {}) };
          for (const [field, value] of Object.entries(patch)) {
            if (field !== "title" && field !== "body" && field !== "tags") {
              throw new ArchiveNotesError(400, "未知文案字段");
            }
            if (value === null) {
              delete copy[field];
              continue;
            }
            const ok = validText(
              value,
              LIMITS[field],
              field === "body",
            );
            if (!ok) {
              throw new ArchiveNotesError(400, "文案格式不正确");
            }
            copy[field] = value;
          }
          if (Object.keys(copy).length) nextPlatforms[platformId] = copy;
          else delete nextPlatforms[platformId];
        }
        if (Object.keys(nextPlatforms).length) next.platforms = nextPlatforms;
        else delete next.platforms;
      }

      this.repo.saveArchiveNotes(episodeId, JSON.stringify(next));
      return this.read(episodeId);
    });
  }
}
