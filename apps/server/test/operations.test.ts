import { afterEach, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerOperations } from "../src/operations.js";

let app: FastifyInstance | undefined;
let dir: string | undefined;
const previousConfig = process.env.MAITIAN_OPERATIONS_CONFIG;
const previousDb = process.env.MAITIAN_OPERATIONS_DB;
afterEach(async () => {
  await app?.close();
  if (previousConfig === undefined) delete process.env.MAITIAN_OPERATIONS_CONFIG; else process.env.MAITIAN_OPERATIONS_CONFIG = previousConfig;
  if (previousDb === undefined) delete process.env.MAITIAN_OPERATIONS_DB; else process.env.MAITIAN_OPERATIONS_DB = previousDb;
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

it("preserves original authentication, write origins and widget URLs through the API bridge", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-operations-"));
  process.env.MAITIAN_OPERATIONS_CONFIG = path.join(dir, "config.json");
  process.env.MAITIAN_OPERATIONS_DB = path.join(dir, "hub.db");
  fs.writeFileSync(process.env.MAITIAN_OPERATIONS_CONFIG, JSON.stringify({ rootPath: dir, web: { key: "test-key", widgetToken: "test-widget", port: 0 }, keepAlive: [] }));
  app = Fastify({ logger: false });
  await registerOperations(app);
  const host = "localhost:5173";
  const call = (url: string, extra = {}) => app!.inject({ url: `/api/operations/${url}`, headers: { host }, ...extra });
  expect((await call("status")).json().available).toBe(true);
  expect((await call("overview")).statusCode).toBe(401);
  expect((await call("session", { method: "POST", payload: { key: "wrong" } })).statusCode).toBe(401);
  const login = await call("session", { method: "POST", payload: { key: "test-key" } });
  expect(login.statusCode).toBe(200);
  const cookie = login.headers["set-cookie"]!.toString().split(";")[0]!;
  const headers = { host, cookie, origin: `http://${host}` };
  const widget = await call("widget-info", { headers });
  expect(widget.statusCode).toBe(200);
  expect(widget.json().code).toContain(`http://${host}`);
  expect(widget.json().code).toContain("/api/operations/widget/code");
  expect(widget.json().html).toContain("复制脚本");
  const unsupported = { method: "POST", payload: { type: "invalid" } };
  expect((await call("account-traffic", { ...unsupported, headers: { ...headers, origin: "https://elsewhere.example" } })).statusCode).toBe(403);
  expect((await call("account-traffic", { ...unsupported, headers })).statusCode).toBe(400);
  for (const url of ["/legacy/", "/legacy/p", "/api/operations/p", "/api/operations/board"]) expect((await app.inject(url)).statusCode).toBe(404);
}, 20_000);

it("reports a structured not-configured status instead of a bare 503", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-operations-missing-"));
  process.env.MAITIAN_OPERATIONS_CONFIG = path.join(dir, "missing.json");
  app = Fastify({ logger: false });
  await registerOperations(app);
  const status = (
    await app.inject({ url: "/api/operations/status" })
  ).json();
  expect(status).toMatchObject({
    available: false,
    demo: false,
    code: "not_configured",
  });
  expect(status.message).toContain("node src/init.mjs");
  const overview = await app.inject({
    url: "/api/operations/overview",
    headers: { host: "localhost:5173" },
  });
  expect(overview.statusCode).toBe(503);
  expect(overview.json()).toMatchObject({
    code: "not_configured",
    demo: false,
  });
});
