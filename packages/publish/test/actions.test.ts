import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishActions } from "../src/actions.js";
import { PublishConfigService } from "../src/config.js";
import { PublishDaemon } from "../src/daemon.js";

let dir: string | undefined;

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

it("returns empty batches without touching Chrome", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-actions-"));
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  const actions = new PublishActions(repo, config);

  await expect(actions.collectAllMetrics()).resolves.toMatchObject({
    episodes: 0,
    collected: 0,
    total: 0,
    lines: [],
  });
  await expect(actions.collectFollowers(["unknown"])).resolves.toEqual(
    {},
  );
  await expect(actions.syncEpisode("missing")).rejects.toThrow(
    "没有这一期",
  );
  repo.saveAccountVideos("bilibili", [
    {
      id: "BV1234567890",
      title: "测试作品",
      url: "https://www.bilibili.com/video/BV1234567890/",
      publishedAt: "2026-11-28T00:00:00.000Z",
      views: 100,
      likes: 10,
    },
  ]);
  const account = repo.accountTraffic(["bilibili"]);
  expect(account.videos[0]).toMatchObject({
    id: "BV1234567890",
    views: 100,
  });
  expect(account.statuses[0]).toMatchObject({
    id: "bilibili",
    count: 1,
  });
  expect(account.history[0]).toMatchObject({
    platform: "bilibili",
    views: 100,
    videos: 1,
  });
  repo.acquireAccountLock("owner", Date.now() + 60000);
  expect(() =>
    repo.acquireAccountLock("other", Date.now() + 60000),
  ).toThrow("正在进行");
  repo.releaseAccountLock("owner");
  const daemon = new PublishDaemon(repo, config, actions);
  await expect(daemon.tick()).resolves.toBeUndefined();
  const project = path.join(dir, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(
    path.join(project, "publish.json"),
    JSON.stringify({
      id: "run-test",
      name: "动作测试",
      platforms: { bilibili: { title: "测试" } },
    }),
  );
  await expect(actions.publishEpisode(project)).rejects.toThrow(
    "发布助手",
  );
  expect(actions.planDirectory(project)).toBe("动作测试");
  expect(repo.getEpisode("run-test")).toMatchObject({
    name: "动作测试",
  });
  expect(repo.getTask("run-test", "bilibili")).toMatchObject({
    state: "planned",
  });
  expect(actions.planDirectory(project)).toBeNull();
  db.close();
});
