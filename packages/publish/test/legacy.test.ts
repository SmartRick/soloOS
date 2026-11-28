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

it("reconstructs the legacy episode shape and serves project covers", async () => {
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
        xhs: {
          title: "平台标题",
          desc: "平台正文",
          tags: ["标签"],
          published_at: "2026-11-28 20:00",
          published_title: "平台标题",
          url: "https://example.com/p/1?utm_campaign=test-campaign",
        },
      },
    }),
  );
  fs.writeFileSync(path.join(project, "cover.jpg"), Buffer.from("cover"));
  fs.writeFileSync(path.join(project, "发布素材.md"), "素材");
  fs.mkdirSync(path.join(project, "发布档案"), { recursive: true });
  fs.writeFileSync(path.join(project, "发布档案", "xhs.jpg"), "shot");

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
  repo.log("ep-1", "", "plan", "演示");
  repo.saveFollowers("xhs", { total: 5000, todayNet: 32 });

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
    campaign: "test-campaign",
    siteOn: false,
  });
  expect(overview.episodes[0]?.platforms).toContain("bilibili");
  expect(overview.episodes[0]?.platforms).not.toContain("zsz");
  expect(overview.episodes[0]?.platforms).not.toContain("wechat");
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
  const shot = legacy.shot("ep-1", "xhs");
  expect(shot?.mime).toBe("image/jpeg");
  expect(fs.readFileSync(shot!.file).toString()).toBe("shot");
  expect(legacy.shot("ep-1", "bilibili")).toBeNull();
  const detail = legacy.episode("ep-1");
  expect(detail?.files).toContain("发布素材.md");
  expect(detail?.tasks[0]).toMatchObject({
    shot: true,
    copy: {
      title: "平台标题",
      body: "平台正文",
      tags: ["标签"],
    },
  });
  expect(detail?.samples).toHaveLength(1);
  expect(detail?.reviews?.[0]).toMatchObject({ age: 1, partial: true });
  const board = await legacy.board();
  expect(board.episodes[0]).toMatchObject({ id: "ep-1", views: 1200 });
  expect(board.metrics[0]).toMatchObject({
    day: "2026-11-28",
    episode_id: "ep-1",
    platform: "xhs",
    views: 1200,
  });
  expect(board.followers[0]).toMatchObject({
    platform: "xhs",
    total: 5000,
  });
  expect(board.samples[0]).toMatchObject({
    episode_id: "ep-1",
    platform: "xhs",
    views: 1200,
  });
  expect(board.feed[0]).toMatchObject({
    episode: 1,
    action: "登记计划",
    result: "演示",
  });
  expect(board.site.sales).toBeUndefined();
  const convert = legacy.convert();
  expect(convert.siteOn).toBe(false);
  expect(convert.site.days).toHaveLength(0);
  const traffic = legacy.traffic();
  expect(traffic.accountTraffic?.statuses).toHaveLength(3);
  expect(traffic.accountTraffic?.videos).toHaveLength(0);
  expect(traffic.accountError).toBe("");
  const system = await legacy.system();
  expect(system.health.platforms.length).toBeGreaterThan(0);
  expect(system.integrations.site.enabled).toBe(false);
  expect(system.bilibiliAccounts).toHaveLength(0);
  db.close();
});
