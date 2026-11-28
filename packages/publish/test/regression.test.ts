import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishActions } from "../src/actions.js";
import { PublishConfigService } from "../src/config.js";
import type { PublishDriver } from "../src/driver.js";

let dir: string | undefined;

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function fixture(base: string) {
  const plugin = path.join(base, "plugin");
  fs.mkdirSync(path.join(plugin, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(plugin, "lib", "publish.js"),
    "export const ADAPTERS = { bilibili: {} };\n",
  );
  fs.writeFileSync(
    path.join(plugin, "lib", "bundle.js"),
    `export const PLATFORMS = { bilibili: { name: "B站", fields: { title: [1, 80] } } };
export const len = (value) => String(value ?? "").length;
export const validate = () => ({ errors: [], warnings: [] });
`,
  );
  const project = path.join(base, "project");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(
    path.join(project, "publish.json"),
    `${JSON.stringify(
      {
        id: "regression-1",
        name: "回归测试",
        schedule: "2026-12-01T18:00:00+08:00",
        platforms: {
          bilibili: { title: "回归测试", desc: "说明" },
        },
      },
      null,
      2,
    )}\n`,
  );
  return { plugin, project };
}

function fakeDriver(): PublishDriver {
  return {
    ensure: async () => {},
    busy: async () => false,
    checkLogin: async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, { ok: true }])),
    runBatch: async (
      _project: unknown,
      batch: string[],
      onState: (state: any) => void,
    ) => {
      const states = batch.map((id) => ({
        id,
        status: "待你发布",
        logs: [],
        tabId: 1,
      }));
      for (const state of states) onState(state);
      return states;
    },
    screenshot: async () => Buffer.from("fixture"),
    evaluate: async (_tab: number, expression: string) =>
      expression.includes("data-mention")
        ? []
        : {
            view: 123,
            like: 4,
            reply: 5,
            favorite: 6,
            share: 7,
            coin: 8,
            danmaku: 9,
          },
    withTab: async (
      _url: string,
      fn: (tab: number) => Promise<unknown>,
    ) => fn(1),
    links: async () => ({
      bilibili: {
        status: "已发布",
        url: "https://www.bilibili.com/video/BV1test",
        time: "2026-11-28 12:00",
      },
    }),
    click: async () => true,
    adoptTabs: async () => [],
    openForLogin: async () => {},
    openTrafficLogin: async () => {},
    close: () => {},
  } as unknown as PublishDriver;
}

it("runs plan, publish, sync and metrics end to end", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-regression-"));
  const { plugin, project } = fixture(dir);
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  const previous = process.env.MAITIAN_PLUGIN_DIR;
  process.env.MAITIAN_PLUGIN_DIR = plugin;
  try {
    config.update({
      rootPath: dir,
      manual: ["bilibili"],
      learnLinks: false,
    });
    const actions = new PublishActions(
      repo,
      config,
      fakeDriver(),
    );

    expect(actions.planDirectory(project)).toBe("回归测试");
    expect(repo.getTask("regression-1", "bilibili")).toMatchObject({
      state: "planned",
    });

    const run = await actions.publishEpisode(project);
    expect(run.started).toEqual(["bilibili"]);
    expect(repo.getTask("regression-1", "bilibili")).toMatchObject({
      state: "awaiting_user",
    });

    const sync = await actions.syncEpisode("regression-1");
    expect(sync.changed).toBe(true);
    expect(repo.getTask("regression-1", "bilibili")).toMatchObject({
      state: "published",
      url: "https://www.bilibili.com/video/BV1test",
    });
    expect(
      fs.existsSync(path.join(project, "发布记录.json")),
    ).toBe(true);

    const metrics = await actions.collectMetrics("regression-1", {
      notifyReport: false,
    });
    expect(metrics).toMatchObject({
      collected: 1,
      total: 123,
    });
    const day = new Date(Date.now() + 8 * 3600e3)
      .toISOString()
      .slice(0, 10);
    expect(
      repo.metricsOn("regression-1", day)[0],
    ).toMatchObject({
      platform: "bilibili",
      views: 123,
      likes: 4,
      comments: 5,
      favorites: 6,
      shares: 7,
    });
  } finally {
    if (previous === undefined)
      delete process.env.MAITIAN_PLUGIN_DIR;
    else process.env.MAITIAN_PLUGIN_DIR = previous;
    db.close();
  }
});
