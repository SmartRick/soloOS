import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { PublishRepository, openDatabase } from "@maitian/db";
import { PublishActions } from "../src/actions.js";
import { PublishConfigService } from "../src/config.js";

let dir: string | undefined;
let env: Record<string, string | undefined> = {};

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  env = {};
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
        id: "bridge-regression",
        name: "桥回归",
        schedule: "2026-12-01T18:00:00+08:00",
        platforms: {
          bilibili: { title: "桥回归", desc: "说明" },
        },
      },
      null,
      2,
    )}\n`,
  );
  return { plugin, project };
}

function bridgeServer() {
  const server = http.createServer((request, response) => {
    if (request.method === "GET") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("ok");
      return;
    }
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const command = JSON.parse(body || "{}");
      const operation =
        command.op === "panel" ? command.name : command.op;
      let result: unknown = null;
      if (operation === "ping") result = true;
      else if (operation === "startRaw")
        result = { ok: true };
      else if (operation === "job")
        result = {
          running: false,
          states: [
            {
              id: "bilibili",
              status: "待你发布",
              logs: [],
              tabId: 1,
            },
          ],
        };
      else if (operation === "links")
        result = {
          ok: true,
          result: {
            bilibili: {
              status: "已发布",
              url: "https://www.bilibili.com/video/BV1bridge",
              time: "2026-11-28 12:00",
            },
          },
        };
      else if (operation === "checkLogin")
        result = { ok: true, result: { bilibili: { ok: true } } };
      else if (operation === "open") result = 1;
      else if (operation === "close") result = true;
      else if (operation === "cdp")
        result =
          command.method === "Page.captureScreenshot"
            ? { data: Buffer.from("fixture").toString("base64") }
            : {
                result: {
                  value: {
                    view: 123,
                    like: 4,
                    reply: 5,
                    favorite: 6,
                    share: 7,
                    coin: 8,
                    danmaku: 9,
                  },
                },
              };
      response.writeHead(200, {
        "content-type": "application/json",
      });
      response.end(JSON.stringify({ ok: true, result }));
    });
  });
  return server;
}

it("runs plan, publish, sync and metrics through the plugin bridge", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-bridge-"));
  env = {
    MAITIAN_BRIDGE_POLL_MS: process.env.MAITIAN_BRIDGE_POLL_MS,
    MAITIAN_BRIDGE_WAIT_MS: process.env.MAITIAN_BRIDGE_WAIT_MS,
    MAITIAN_PLUGIN_DIR: process.env.MAITIAN_PLUGIN_DIR,
  };
  process.env.MAITIAN_BRIDGE_POLL_MS = "20";
  process.env.MAITIAN_BRIDGE_WAIT_MS = "5";
  const { plugin, project } = fixture(dir);
  process.env.MAITIAN_PLUGIN_DIR = plugin;
  const server = bridgeServer();
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", resolve),
  );
  const port = (server.address() as AddressInfo).port;
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  const config = new PublishConfigService(repo, { repoRoot: dir });
  config.update({
    driver: "plugin",
    bridge: `http://127.0.0.1:${port}`,
    rootPath: dir,
    manual: ["bilibili"],
    learnLinks: false,
  });
  const actions = new PublishActions(repo, config);
  try {
    expect(actions.planDirectory(project)).toBe("桥回归");
    expect(repo.getTask("bridge-regression", "bilibili")).toMatchObject({
      state: "planned",
    });

    const run = await actions.publishEpisode(project);
    expect(run.started).toEqual(["bilibili"]);
    expect(repo.getTask("bridge-regression", "bilibili")).toMatchObject({
      state: "awaiting_user",
    });

    const sync = await actions.syncEpisode("bridge-regression");
    expect(sync.changed).toBe(true);
    expect(repo.getTask("bridge-regression", "bilibili")).toMatchObject({
      state: "published",
      url: "https://www.bilibili.com/video/BV1bridge",
    });

    const metrics = await actions.collectMetrics("bridge-regression", {
      notifyReport: false,
    });
    expect(metrics).toMatchObject({ collected: 1, total: 123 });
    const day = new Date(Date.now() + 8 * 3600e3)
      .toISOString()
      .slice(0, 10);
    expect(
      repo.metricsOn("bridge-regression", day)[0],
    ).toMatchObject({
      platform: "bilibili",
      views: 123,
      likes: 4,
      comments: 5,
      favorites: 6,
      shares: 7,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
