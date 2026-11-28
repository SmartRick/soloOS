import fs from "node:fs";
import path from "node:path";
import type { PublishRepository } from "@maitian/db";
import { nowIso } from "@maitian/db";

export interface PublishWebSettings {
  port: number;
  key: string;
  login?: string;
  widgetToken?: string;
  owner?: string;
  avatar?: string;
  access?: Record<string, unknown>;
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
  learnLinks: boolean;
  feishuWebhook: string;
  xHandle: string;
  web: PublishWebSettings;
  site: Record<string, unknown> | null;
  board: Record<string, unknown> | null;
  tunnel: Record<string, unknown> | null;
  [key: string]: unknown;
}

export const DEFAULT_PUBLISH_SETTINGS: PublishSettings = {
  name: "麦田",
  driver: "direct",
  plugin: "store",
  bridge: "http://127.0.0.1:8765",
  chromePort: 9333,
  chromeProfile: "~/.publish-hub/chrome-profile",
  rootPath: "",
  nasUrl: "",
  batches: [
    ["bilibili", "douyin"],
    ["xhs", "channels"],
    ["zsz", "x"],
    ["youtube"],
    ["instagram", "threads"],
  ],
  auto: ["zsz", "x", "youtube", "instagram", "threads"],
  manual: ["bilibili", "douyin", "xhs", "channels"],
  keepAlive: ["channels"],
  keepAliveMinutes: 60,
  disabled: [],
  sampleHours: 6,
  learnLinks: true,
  feishuWebhook: "",
  xHandle: "",
  web: { port: 8787, key: "" },
  site: null,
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
    ? value.map((row) => strings(row, []).filter(Boolean)).filter((row) => row.length)
    : fallback;
}

function number(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function normalizePublishSettings(raw: unknown): PublishSettings {
  const value = record(raw);
  const web = record(value.web);
  return {
    ...DEFAULT_PUBLISH_SETTINGS,
    ...value,
    name: text(value.name, DEFAULT_PUBLISH_SETTINGS.name),
    driver: text(value.driver, DEFAULT_PUBLISH_SETTINGS.driver),
    plugin: text(value.plugin, DEFAULT_PUBLISH_SETTINGS.plugin),
    pluginDir: value.pluginDir == null ? undefined : text(value.pluginDir, ""),
    bridge: text(value.bridge, DEFAULT_PUBLISH_SETTINGS.bridge),
    chromePort: number(value.chromePort, DEFAULT_PUBLISH_SETTINGS.chromePort),
    chromeProfile: text(
      value.chromeProfile,
      DEFAULT_PUBLISH_SETTINGS.chromeProfile,
    ),
    rootPath: text(value.rootPath, DEFAULT_PUBLISH_SETTINGS.rootPath),
    nasUrl: text(value.nasUrl, DEFAULT_PUBLISH_SETTINGS.nasUrl),
    batches: batches(value.batches, DEFAULT_PUBLISH_SETTINGS.batches),
    auto: strings(value.auto, DEFAULT_PUBLISH_SETTINGS.auto),
    manual: strings(value.manual, DEFAULT_PUBLISH_SETTINGS.manual),
    keepAlive: strings(value.keepAlive, DEFAULT_PUBLISH_SETTINGS.keepAlive),
    keepAliveMinutes: number(
      value.keepAliveMinutes,
      DEFAULT_PUBLISH_SETTINGS.keepAliveMinutes,
    ),
    disabled: strings(value.disabled, DEFAULT_PUBLISH_SETTINGS.disabled),
    sampleHours: number(value.sampleHours, DEFAULT_PUBLISH_SETTINGS.sampleHours),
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
      port: number(web.port, DEFAULT_PUBLISH_SETTINGS.web.port),
      key: text(web.key, DEFAULT_PUBLISH_SETTINGS.web.key),
    },
    site: value.site && typeof value.site === "object" ? record(value.site) : null,
    board:
      value.board && typeof value.board === "object"
        ? record(value.board)
        : null,
    tunnel:
      value.tunnel && typeof value.tunnel === "object"
        ? record(value.tunnel)
        : null,
  };
}

function mergeSettings(
  base: PublishSettings,
  patch: Record<string, unknown>,
): PublishSettings {
  return normalizePublishSettings({
    ...base,
    ...patch,
    web: { ...base.web, ...record(patch.web) },
    site:
      patch.site === null
        ? null
        : patch.site === undefined
          ? base.site
          : { ...(base.site ?? {}), ...record(patch.site) },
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
 * Publish settings live in the new SQLite database. On first read, a legacy
 * config.json is imported once so the old data/publish setup is not lost.
 */
export class PublishConfigService {
  constructor(
    private readonly repo: PublishRepository,
    private readonly options: { repoRoot: string; legacyPath?: string } = {
      repoRoot: process.cwd(),
    },
  ) {}

  get(): PublishSettings {
    const saved = this.repo.getSetting<unknown>("publish.config", null);
    if (saved) return normalizePublishSettings(saved);
    const imported = this.importLegacy();
    return imported ?? normalizePublishSettings(null);
  }

  update(patch: unknown): PublishSettings {
    const next = mergeSettings(this.get(), record(patch));
    this.repo.setSetting("publish.config", next);
    return next;
  }

  isConfigured(): boolean {
    const saved = this.repo.getSetting<unknown>("publish.config", null);
    if (saved) return Boolean(normalizePublishSettings(saved).rootPath.trim());
    if (!fs.existsSync(this.legacyPath())) return false;
    return Boolean(this.importLegacy()?.rootPath.trim());
  }

  legacyFileExists(): boolean {
    return fs.existsSync(this.legacyPath());
  }

  importLegacy(): PublishSettings | null {
    const file = this.legacyPath();
    if (!fs.existsSync(file)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
      const settings = normalizePublishSettings(raw);
      this.repo.setSetting("publish.config", settings);
      this.repo.setMeta("legacyConfigImportedAt", nowIso());
      this.repo.setMeta("legacyConfigPath", file);
      return settings;
    } catch {
      return null;
    }
  }

  legacyPath(): string {
    return (
      this.options.legacyPath ??
      process.env.MAITIAN_OPERATIONS_CONFIG ??
      process.env.MAITIAN_CONFIG ??
      path.join(this.options.repoRoot, "config.json")
    );
  }

  legacyDbPath(): string {
    return (
      process.env.MAITIAN_OPERATIONS_DB ??
      path.join(this.options.repoRoot, "data", "hub.db")
    );
  }
}
