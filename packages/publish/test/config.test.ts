import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishConfigService } from "../src/config.js";

let dir: string | undefined;

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

it("stores publish settings purely in SQLite and ignores legacy config.json", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-config-"));
  fs.writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({ name: "旧配置", rootPath: "/old/path", web: { port: 8787 } }),
  );
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });

  expect(config.isConfigured()).toBe(true);
  expect(config.get()).toMatchObject({
    name: "麦田",
    rootPath: "./data/videos",
    chromeProfile: "~/publish-hub/chrome-profile",
    web: { host: "127.0.0.1", port: 8790, key: "" },
  });
  expect(config.resolveRoot()).toBe(path.resolve(dir, "data", "videos"));

  let notified = 0;
  const off = config.onChange(() => {
    notified += 1;
  });
  config.update({ name: "新麦田", rootPath: "/videos", web: { key: "secret" } });
  off();

  expect(notified).toBe(1);
  expect(config.isConfigured()).toBe(true);
  expect(config.get()).toMatchObject({
    name: "新麦田",
    rootPath: "/videos",
    web: { host: "127.0.0.1", port: 8790, key: "secret" },
  });
  db.close();
});
