import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishConfigService } from "../src/config.js";
import { PublishLegacyService } from "../src/legacy.js";

let dir: string | undefined;

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

it("reconstructs the legacy episode shape and serves project covers", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-publish-legacy-"));
  const project = path.join(dir, "ep-1");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(
    path.join(project, "publish.json"),
    JSON.stringify({
      nick: "测试账号",
      durationSec: 62,
      covers: { "4x3": "cover.jpg" },
      platforms: {
        xhs: { published_at: "2026-11-28 20:00", published_title: "平台标题" },
      },
    }),
  );
  fs.writeFileSync(path.join(project, "cover.jpg"), Buffer.from("cover"));
  fs.writeFileSync(path.join(project, "发布素材.md"), "素材");

  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  const legacy = new PublishLegacyService(repo, config);
  repo.upsertEpisode({
    id: "ep-1",
    episode: 1,
    name: "测试账号｜迁移样例",
    dir: project,
    schedule: "2026-11-28 20:00",
  });
  repo.setTask("ep-1", "xhs", "published", "", {
    url: "https://example.com/p/1",
    publishedAt: "2026-11-28T12:00:00.000Z",
    publishedTitle: "迁移标题",
  });
  repo.saveMetric("2026-11-28", "ep-1", "xhs", {
    views: 1200,
    likes: 80,
    comments: 9,
    favorites: 12,
    shares: 5,
  });

  const overview = legacy.overview();
  expect(overview.episodes[0]).toMatchObject({
    id: "ep-1",
    episode: 1,
    short: "测试账号",
    nick: "测试账号",
    covers: ["4x3"],
    durationSec: 62,
    views: 1200,
    inter: 106,
  });
  expect(overview.episodes[0]?.coverVer).toBeTruthy();
  expect(overview.episodes[0]?.tasks[0]).toMatchObject({
    platform: "xhs",
    state: "published",
    publishedTitle: "迁移标题",
    m: { views: 1200, likes: 80 },
  });
  const cover = legacy.cover("ep-1", "4x3");
  expect(cover?.mime).toBe("image/jpeg");
  expect(fs.readFileSync(cover!.file).toString()).toBe("cover");
  expect(legacy.episode("ep-1")?.files).toContain("发布素材.md");
  db.close();
});
