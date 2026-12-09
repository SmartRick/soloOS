import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishActions } from "../src/actions.js";
import { PublishConfigService } from "../src/config.js";
import {
  articleArgs,
  articleAvailable,
  startArticleJob,
} from "../src/article.js";
import { pluginInfo } from "../src/plugin.js";

let dir: string | undefined;

afterEach(() => {
  if (dir)
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  dir = undefined;
});

function pluginFixture(base: string, withArticle = true) {
  const plugin = path.join(base, "plugin");
  fs.mkdirSync(path.join(plugin, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(plugin, "lib", "publish.js"),
    "export const ADAPTERS = {};\n",
  );
  fs.writeFileSync(
    path.join(plugin, "lib", "bundle.js"),
    `export const PLATFORMS = { x: { name: "X", fields: { text: [0, 10000] } } };
export const len = (value) => String(value ?? "").length;
export const validate = () => ({ errors: [], warnings: [] });
`,
  );
  if (withArticle) {
    fs.mkdirSync(path.join(plugin, "tools"), { recursive: true });
    fs.writeFileSync(
      path.join(plugin, "tools", "x-article-quote.mjs"),
      "console.log('article');\n",
    );
  }
  return plugin;
}

function articleProject(base: string) {
  const project = path.join(base, "project");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(
    path.join(project, "publish.json"),
    `${JSON.stringify(
      {
        id: "article-test",
        name: "长文测试",
        schedule: "2026-12-01T18:00:00+08:00",
        video: "成片.mp4",
        platforms: {
          x: {
            mode: "article+quote",
            article: "长文正文",
            text: "视频帖文案",
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  return project;
}

it("uses MAITIAN_PLUGIN_DIR as a local plugin override", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-article-"));
  const plugin = pluginFixture(dir);
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  const previous = process.env.MAITIAN_PLUGIN_DIR;
  process.env.MAITIAN_PLUGIN_DIR = plugin;
  try {
    const settings = config.get();
    expect(pluginInfo(settings)).toMatchObject({
      source: "local",
      dir: plugin,
    });
    expect(articleAvailable(settings)).toBe(true);
  } finally {
    if (previous === undefined)
      delete process.env.MAITIAN_PLUGIN_DIR;
    else process.env.MAITIAN_PLUGIN_DIR = previous;
    db.close();
  }
});

it("builds the article job arguments and detects a local plugin", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-article-"));
  const plugin = pluginFixture(dir);
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  config.update({ plugin: "local", pluginDir: plugin });
  const settings = config.get();
  expect(articleAvailable(settings)).toBe(true);
  const args = articleArgs(settings, {
    article: "长文正文",
    video: path.join(dir, "成片.mp4"),
    textFile: path.join(dir, "x.txt"),
    schedule: "2026-12-01T18:00:00+08:00",
    hubId: "article-test",
  });
  expect(args[0]).toContain("x-article-quote.mjs");
  expect(args).toEqual(
    expect.arrayContaining([
      "--draft",
      "长文正文",
      "--prep",
      "20",
      "--hub-id",
      "article-test",
    ]),
  );
  db.close();
});

it("spawns the article script with the text and schedule", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-article-"));
  const plugin = pluginFixture(dir);
  fs.writeFileSync(
    path.join(plugin, "tools", "x-article-quote.mjs"),
    `import fs from "node:fs";
const text = process.argv[process.argv.indexOf("--text") + 1];
const hub = process.argv[process.argv.indexOf("--hub-id") + 1];
fs.appendFileSync(text, "\\nSTARTED:" + hub);
`,
  );
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  config.update({ plugin: "local", pluginDir: plugin });
  const settings = config.get();
  const data = path.join(dir, "data");
  const job = await startArticleJob(
    settings,
    {
      article: "长文草稿标题",
      text: "引用长文的视频帖文案",
      video: path.join(dir, "成片.mp4"),
      schedule: "2026-12-01T18:00:00+08:00",
      hubId: "article-test",
    },
    data,
    { ensureBridge: async () => {}, openPanel: () => {} },
  );
  expect(job.started).toBe(true);
  const deadline = Date.now() + 5000;
  while (
    Date.now() < deadline &&
    !fs.readFileSync(job.textFile, "utf8").includes("STARTED:")
  )
    await new Promise((resolve) => setTimeout(resolve, 100));
  const written = fs.readFileSync(job.textFile, "utf8");
  expect(written).toContain("引用长文的视频帖文案");
  expect(written).not.toContain("长文草稿标题");
  expect(written).toContain("STARTED:article-test");
  db.close();
});

it("schedules X article mode without touching Chrome", async () => {  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-article-"));
  const plugin = pluginFixture(dir);
  const project = articleProject(dir);
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  config.update({ plugin: "local", pluginDir: plugin });
  const actions = new PublishActions(repo, config);
  const result = await actions.publishEpisode(project);
  expect(result.started).toEqual([]);
  expect(repo.getTask("article-test", "x")).toMatchObject({
    state: "scheduled",
  });
  expect(repo.getTask("article-test", "x")?.detail).toContain(
    "长文模式",
  );
  db.close();
});

it("rejects article mode without the local article tool", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-article-"));
  const plugin = pluginFixture(dir, false);
  const project = articleProject(dir);
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  config.update({ plugin: "local", pluginDir: plugin });
  const actions = new PublishActions(repo, config);
  await expect(actions.publishEpisode(project)).rejects.toThrow(
    "长文模式",
  );
  db.close();
});
