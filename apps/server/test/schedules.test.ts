import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext, type AppContext } from "../src/context.js";
import { loadConfig } from "../src/config.js";

let ctx: AppContext | undefined;
let dir: string | undefined;

afterEach(() => {
  ctx?.scheduler.stop();
  ctx?.jobRunner.stop();
  ctx?.db.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  ctx = undefined;
  dir = undefined;
});

async function waitFor(predicate: () => boolean, timeoutMs = 3000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("timeout");
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

it("stores schedules and runs a due review through the job queue", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-schedule-"));
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo: true,
    dataDir: dir,
    dbPath: path.join(dir, "demo.db"),
    datax: { ...base.datax, apiKey: "" },
    agent: { ...base.agent, apiKey: "" },
  });
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  const schedule = ctx.core.schedules.update("demo-creator", {
    enabled: true,
    intelTime: "23:59",
    reviewTime: now,
    platforms: ["douyin"],
  });
  expect(schedule).toMatchObject({
    enabled: true,
    reviewTime: now,
    platforms: ["douyin"],
  });
  ctx.jobRunner.start();
  ctx.scheduler.start();
  await waitFor(() => ctx!.core.reviews.list("demo-creator").length > 0);
  const review = ctx.core.reviews.list("demo-creator")[0]!;
  expect(review.summary).toContain("内容库");
  expect(review.metrics).toHaveProperty("recommendations");
  const jobs = ctx.core.jobs.list({ personaId: "demo-creator" });
  expect(
    jobs.some(
      (job) =>
        job.type === "persona.review_scheduled" && job.status === "done",
    ),
  ).toBe(true);
  expect(ctx.core.schedules.get("demo-creator")?.lastReviewDay).toBe(
    review.day,
  );
});
