import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishActions } from "../src/actions.js";
import { PublishConfigService } from "../src/config.js";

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
  db.close();
});
