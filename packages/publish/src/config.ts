import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { PublishRepository } from "@maitian/db";
import {
  DEFAULT_PUBLISH_SCHEDULES,
  ScheduleConflictError,
  normalizeSchedules,
  safeNormalizeSchedules,
  type PublishSchedules,
} from "./schedules.js";

export interface PublishWebSettings {
  host: string;
  port: number;
  key: string;
  login?: string;
  widgetToken?: string;
  owner?: string;
  avatar?: string;
  access?: Record<string, unknown>;
}

export interface PublishOnboardingSettings {
  intent: "monitor" | "publish";
  platforms: string[];
  completed?: boolean;
}

export interface PublishSettings {
  name: string;
  driver: string;
  plugin: string;
  pluginDir?: string;
  bridge: string;
  chromePort: number;
  chromeProfile: string;
  rootPath: string;
  nasUrl: string;
  batches: string[][];
  auto: string[];
  manual: string[];
  keepAlive: string[];
  keepAliveMinutes: number;
  disabled: string[];
  sampleHours: number;
  accountTrafficAuto?: boolean;
  learnLinks: boolean;
  feishuWebhook: string;
  xHandle: string;
  web: PublishWebSettings;
  schedules: PublishSchedules;
  board: Record<string, unknown> | null;
  tunnel: Record<string, unknown> | null;
  onboarding?: PublishOnboardingSettings | null;
  [key: string]: unknown;
}

/** 默认视频工程根目录（相对于软件启动根目录，无需手动填写即可开箱使用） */
export const DEFAULT_ROOT_PATH = "./data/videos";

export function resolveRootPath(
  raw: string | undefined | null,
  baseDir: string = process.cwd(),
): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  const effective = trimmed || DEFAULT_ROOT_PATH;
  if (effective === "~") return os.homedir();
  if (effective.startsWith("~/") || effective.startsWith("~\\")) {
    return path.resolve(os.homedir(), effective.slice(2));
  }
  return path.isAbsolute(effective)
    ? path.resolve(effective)
    : path.resolve(baseDir, effective);
}

export const DEFAULT_PUBLISH_SETTINGS: PublishSettings = {
  name: "麦田",
  driver: "direct",
  plugin: "store",
  bridge: "http://127.0.0.1:8765",
  chromePort: 9333,
  chromeProfile: "~/publish-hub/chrome-profile",
  rootPath: DEFAULT_ROOT_PATH,
  nasUrl: "",
  batches: [
    ["bilibili", "douyin"],
    ["xhs", "channels"],
    ["x"],
    ["youtube"],
    ["instagram", "threads"],
  ],
  auto: ["x", "youtube", "instagram", "threads"],
  manual: ["bilibili", "douyin", "xhs", "channels"],
  keepAlive: ["channels"],
  keepAliveMinutes: 60,
  disabled: [],
  sampleHours: 6,
  accountTrafficAuto: false,
  learnLinks: true,
  feishuWebhook: "",
  xHandle: "",
  web: { host: "127.0.0.1", port: 8790, key: "" },
  schedules: {
    daemon: { ...DEFAULT_PUBLISH_SCHEDULES.daemon },
  },
  board: null,
  tunnel: null,
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strings(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : fallback;
}

function batches(value: unknown, fallback: string[][]): string[][] {
  return Array.isArray(value)
    ? value
        .map((row) => strings(row, []).filter((id) => id && id !== "zsz"))
        .filter((row) => row.length)
    : fallback;
}

function number(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function normalizePublishSettings(raw: unknown): PublishSettings {
  const { site: _ignoredSite, ...value } = record(raw);
  const web = record(value.web);
  return {
    ...DEFAULT_PUBLISH_SETTINGS,
    ...value,
    name: text(value.name, DEFAULT_PUBLISH_SETTINGS.name),
    driver: text(value.driver, DEFAULT_PUBLISH_SETTINGS.driver),
    plugin: text(value.plugin, DEFAULT_PUBLISH_SETTINGS.plugin),
    pluginDir:
      value.pluginDir == null ||
      (typeof value.pluginDir === "string" && !value.pluginDir.trim())
        ? undefined
        : text(value.pluginDir, "").trim(),
    bridge: text(value.bridge, DEFAULT_PUBLISH_SETTINGS.bridge),
    chromePort: number(value.chromePort, DEFAULT_PUBLISH_SETTINGS.chromePort),
    chromeProfile: text(
      value.chromeProfile,
      DEFAULT_PUBLISH_SETTINGS.chromeProfile,
    ),
    rootPath: text(value.rootPath, "").trim() || DEFAULT_ROOT_PATH,
    nasUrl: text(value.nasUrl, DEFAULT_PUBLISH_SETTINGS.nasUrl),
    batches: batches(value.batches, DEFAULT_PUBLISH_SETTINGS.batches),
    auto: strings(value.auto, DEFAULT_PUBLISH_SETTINGS.auto).filter((id) => id !== "zsz"),
    manual: strings(value.manual, DEFAULT_PUBLISH_SETTINGS.manual).filter((id) => id !== "zsz"),
    keepAlive: strings(value.keepAlive, DEFAULT_PUBLISH_SETTINGS.keepAlive).filter((id) => id !== "zsz"),
    keepAliveMinutes: number(
      value.keepAliveMinutes,
      DEFAULT_PUBLISH_SETTINGS.keepAliveMinutes,
    ),
    disabled: strings(value.disabled, DEFAULT_PUBLISH_SETTINGS.disabled).filter((id) => id !== "zsz"),
    sampleHours: number(value.sampleHours, DEFAULT_PUBLISH_SETTINGS.sampleHours),
    accountTrafficAuto: value.accountTrafficAuto === true,
    learnLinks:
      typeof value.learnLinks === "boolean"
        ? value.learnLinks
        : DEFAULT_PUBLISH_SETTINGS.learnLinks,
    feishuWebhook: text(
      value.feishuWebhook,
      DEFAULT_PUBLISH_SETTINGS.feishuWebhook,
    ),
    xHandle: text(value.xHandle, DEFAULT_PUBLISH_SETTINGS.xHandle),
    web: {
      ...DEFAULT_PUBLISH_SETTINGS.web,
      ...web,
      host: text(web.host, DEFAULT_PUBLISH_SETTINGS.web.host),
      port: number(web.port, DEFAULT_PUBLISH_SETTINGS.web.port),
      key: text(web.key, DEFAULT_PUBLISH_SETTINGS.web.key),
      access:
        web.access && typeof web.access === "object" && !Array.isArray(web.access)
          ? (web.access as Record<string, unknown>)
          : undefined,
    },
    schedules: safeNormalizeSchedules(value.schedules),
    board:
      value.board && typeof value.board === "object"
        ? record(value.board)
        : null,
    tunnel:
      value.tunnel && typeof value.tunnel === "object"
        ? record(value.tunnel)
        : null,
    onboarding: (() => {
      if (!value.onboarding || typeof value.onboarding !== "object" || Array.isArray(value.onboarding)) {
        return null;
      }
      const ob = value.onboarding as Record<string, unknown>;
      const intent = ob.intent === "monitor" || ob.intent === "publish" ? ob.intent : "monitor";
      const platforms = [
        ...new Set(strings(ob.platforms, []).filter((id) => id && id !== "zsz")),
      ];
      return {
        intent,
        platforms,
        completed: ob.completed === true,
      };
    })(),
  };
}

function mergeSettings(
  base: PublishSettings,
  patch: Record<string, unknown>,
): PublishSettings {
  const { site: _ignoredSite, ...restBase } = base;
  const { site: _ignoredPatchSite, ...restPatch } = patch;
  return normalizePublishSettings({
    ...restBase,
    ...restPatch,
    web: { ...base.web, ...record(patch.web) },
    board:
      patch.board === null
        ? null
        : patch.board === undefined
          ? base.board
          : { ...(base.board ?? {}), ...record(patch.board) },
    tunnel:
      patch.tunnel === null
        ? null
        : patch.tunnel === undefined
          ? base.tunnel
          : { ...(base.tunnel ?? {}), ...record(patch.tunnel) },
  });
}

/**
 * 发布配置统一存储在 SQLite `publish_settings`（key: `publish.config`），不再读取或导入旧 `config.json`。
 */
export class PublishConfigService {
  private readonly listeners = new Set<() => void>();
  readonly baseDir: string;

  constructor(
    private readonly repo: PublishRepository,
    options?: { repoRoot?: string },
  ) {
    this.baseDir = path.resolve(options?.repoRoot ?? process.cwd());
  }

  resolveRoot(raw?: string | null): string {
    return resolveRootPath(raw ?? this.get().rootPath, this.baseDir);
  }

  ensureRootDir(): string {
    const resolved = this.resolveRoot();
    try {
      fs.mkdirSync(resolved, { recursive: true });
    } catch {
      // Non-writable custom mount path will be surfaced via health.nas = false.
    }
    return resolved;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notifyChanged(): void {
    for (const listener of this.listeners) listener();
  }

  get(): PublishSettings {
    const saved = this.repo.getSetting<unknown>("publish.config", null);
    return normalizePublishSettings(saved);
  }

  update(patch: unknown): PublishSettings {
    const patchRecord = record(patch);
    if (patchRecord.schedules !== undefined) {
      patchRecord.schedules = normalizeSchedules(patchRecord.schedules);
    }
    const next = mergeSettings(this.get(), patchRecord);
    this.repo.setSetting("publish.config", next);
    this.notifyChanged();
    return next;
  }

  getSchedules(): PublishSchedules {
    return safeNormalizeSchedules(this.get().schedules);
  }

  saveSchedules(
    rawSchedules: unknown,
    expectedSchedules?: unknown,
  ): PublishSchedules {
    const normalized = normalizeSchedules(rawSchedules);
    const saved = this.repo.runImmediate(() => {
      const current = this.get();
      const currentSchedules = safeNormalizeSchedules(current.schedules);
      if (
        expectedSchedules !== undefined &&
        !isDeepStrictEqual(
          currentSchedules,
          safeNormalizeSchedules(expectedSchedules),
        )
      ) {
        throw new ScheduleConflictError();
      }
      const next: PublishSettings = { ...current, schedules: normalized };
      this.repo.setSetting("publish.config", next);
      return normalized;
    });
    this.notifyChanged();
    return saved;
  }

  isConfigured(): boolean {
    const saved = this.repo.getSetting<unknown>("publish.config", null);
    if (!saved) return Boolean(DEFAULT_ROOT_PATH);
    return Boolean(normalizePublishSettings(saved).rootPath.trim());
  }
}
