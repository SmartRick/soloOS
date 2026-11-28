import { expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishConfigService } from "../src/config.js";
import { PublishReviewService } from "../src/review.js";

it("formats review cards and emits due reviews", () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "maitian-review-"),
  );
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, {
    repoRoot: dir,
  });
  const service = new PublishReviewService(repo, config);
  const publishedAt = new Date(Date.now() - 864e5).toISOString();
  const day = new Date()
    .toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" })
    .slice(0, 10);
  repo.upsertEpisode({
    id: "ep-1",
    episode: 1,
    name: "第 1 期·测试",
    dir,
    schedule: publishedAt,
  });
  repo.setTask("ep-1", "bilibili", "published", "", {
    url: "https://www.bilibili.com/video/BV1",
  });
  repo.saveSnapshot("ep-1", { nick: "测试昵称" });
  repo.saveMetric(day, "ep-1", "bilibili", {
    views: 1000,
    likes: 50,
    comments: 10,
    favorites: 5,
    shares: 5,
  });
  repo.saveFollowers("bilibili", { total: 1234 });

  const review = service.review(
    repo.getEpisode("ep-1")!,
    1,
    { nickOf: () => "测试昵称" },
  );
  expect(review.cur.views).toBe(1000);
  expect(review.fans.sum).toBe(0);
  const text = service.reviewText(review);
  expect(text).toContain("第 1 期发布 1 天复盘｜测试昵称");
  expect(text).toContain("全平台播放 1,000");
  expect(text).toContain("B站：播放 1,000");
  expect(text).toContain("互动率 7.0%");

  const due = service.due(() => true);
  expect(due.some((message) => message.includes("复盘｜"))).toBe(
    true,
  );
  fs.rmSync(dir, { recursive: true, force: true });
  db.close();
});
