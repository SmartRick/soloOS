import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishConfigService } from "../src/config.js";
import { migrateLegacyPublishData } from "../src/migrate.js";

let dir: string | undefined;

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function createLegacyDb(file: string): void {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE episodes (id TEXT PRIMARY KEY, episode INTEGER, name TEXT, dir TEXT, schedule TEXT, created_at TEXT);
    CREATE TABLE tasks (episode_id TEXT, platform TEXT, state TEXT, detail TEXT, url TEXT, tab_id INTEGER, updated_at TEXT, published_at TEXT, published_title TEXT, PRIMARY KEY (episode_id, platform));
    CREATE TABLE metrics (day TEXT, episode_id TEXT, platform TEXT, views INTEGER, likes INTEGER, comments INTEGER, favorites INTEGER, shares INTEGER, extra TEXT, collected_at TEXT, PRIMARY KEY (day, episode_id, platform));
    CREATE TABLE samples (ts TEXT, episode_id TEXT, platform TEXT, views INTEGER, likes INTEGER, comments INTEGER, favorites INTEGER, shares INTEGER, PRIMARY KEY (ts, episode_id, platform));
    CREATE TABLE snapshots (episode_id TEXT PRIMARY KEY, taken_at TEXT, project TEXT);
    CREATE TABLE followers (day TEXT, platform TEXT, total INTEGER, gain INTEGER, loss INTEGER, source TEXT, collected_at TEXT, PRIMARY KEY (day, platform));
    CREATE TABLE site_daily (day TEXT PRIMARY KEY, reg INTEGER, vip INTEGER, orders INTEGER, revenue REAL);
    CREATE TABLE logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, episode_id TEXT, platform TEXT, action TEXT, result TEXT);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
  `);
  db.prepare(
    "INSERT INTO episodes VALUES ('ep-1', 1, '第一期', 'projects/ep-1', '2026-11-28 20:00', '2026-11-25T00:00:00.000Z')",
  ).run();
  db.prepare(
    "INSERT INTO tasks VALUES ('ep-1', 'xhs', 'published', '', 'https://example.com/p/1', 3, '2026-11-28T12:00:00.000Z', '2026-11-28T12:01:00.000Z', '第一篇')",
  ).run();
  db.prepare(
    "INSERT INTO metrics VALUES ('2026-11-28', 'ep-1', 'xhs', 1200, 80, 9, 12, 5, '{}', '2026-11-28T12:05:00.000Z')",
  ).run();
  db.prepare(
    "INSERT INTO samples VALUES ('2026-11-28T12:05', 'ep-1', 'xhs', 1200, 80, 9, 12, 5)",
  ).run();
  db.prepare(
    "INSERT INTO snapshots VALUES ('ep-1', '2026-11-28T12:00:00.000Z', '{\"platforms\":{}}')",
  ).run();
  db.prepare(
    "INSERT INTO followers VALUES ('2026-11-28', 'xhs', 5000, 20, 3, 'live', '2026-11-28T12:00:00.000Z')",
  ).run();
  db.prepare(
    "INSERT INTO site_daily (day, reg, vip, orders, revenue) VALUES ('2026-11-28', 4, 1, 2, 99.5)",
  ).run();
  db.prepare(
    "INSERT INTO logs (ts, episode_id, platform, action, result) VALUES ('2026-11-28T12:00:00.000Z', 'ep-1', 'xhs', 'state', 'published')",
  ).run();
  db.prepare("INSERT INTO meta (key, value) VALUES ('metricsDay', '2026-11-28')").run();
  db.close();
}

it("dry-runs and applies legacy publish data into the new database", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-publish-migrate-"));
  const legacy = path.join(dir, "hub.db");
  createLegacyDb(legacy);
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);

  const dry = migrateLegacyPublishData({
    sourcePath: legacy,
    target: repo,
    dryRun: true,
  });
  expect(dry).toMatchObject({ sourceExists: true, applied: false });
  expect(dry.tables.episodes).toMatchObject({ source: 1, copied: 0 });
  expect(repo.episodes()).toHaveLength(0);

  const applied = migrateLegacyPublishData({
    sourcePath: legacy,
    target: repo,
  });
  expect(applied.applied).toBe(true);
  expect(applied.tables.episodes).toMatchObject({ source: 1, copied: 1 });
  expect(applied.tables.tasks).toMatchObject({ source: 1, copied: 1 });
  expect(applied.tables.metrics).toMatchObject({ source: 1, copied: 1 });
  expect(repo.getEpisode("ep-1")).toMatchObject({
    name: "第一期",
    episode: 1,
    schedule: "2026-11-28 20:00",
  });
  expect(repo.getTask("ep-1", "xhs")).toMatchObject({
    state: "published",
    url: "https://example.com/p/1",
    publishedTitle: "第一篇",
  });
  expect(repo.metricsForEpisode("ep-1")[0]).toMatchObject({
    day: "2026-11-28",
    views: 1200,
    likes: 80,
  });
  expect(repo.followers({ days: 10 })[0]).toMatchObject({
    platform: "xhs",
    total: 5000,
  });
  expect(repo.getMeta("legacyDbImportedAt")).toBeTruthy();

  migrateLegacyPublishData({ sourcePath: legacy, target: repo });
  expect(repo.episodes()).toHaveLength(1);
  expect(repo.metricsForEpisode("ep-1")).toHaveLength(1);
  db.close();
});

it("returns a no-op report when the legacy database does not exist", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-publish-empty-"));
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const report = migrateLegacyPublishData({
    sourcePath: path.join(dir, "missing.db"),
    target: repo,
  });
  expect(report).toMatchObject({ sourceExists: false, applied: false });
  expect(report.tables).toEqual({});
  db.close();
});

it("imports legacy config.json once and keeps settings editable", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-publish-config-"));
  const configPath = path.join(dir, "config.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      name: "旧配置",
      rootPath: "D:/publish",
      chromePort: 9444,
      batches: [["xhs"]],
      web: { port: 8787, key: "old-key" },
    }),
  );
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, {
    repoRoot: dir,
    legacyPath: configPath,
  });
  const settings = config.get();
  expect(settings).toMatchObject({
    name: "旧配置",
    rootPath: "D:/publish",
    chromePort: 9444,
    batches: [["xhs"]],
  });
  expect(config.isConfigured()).toBe(true);
  const updated = config.update({ chromePort: 9555 });
  expect(updated.chromePort).toBe(9555);
  expect(config.get().chromePort).toBe(9555);
  db.close();
});
