import { afterEach, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext, type AppContext } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import { seedDemo } from "../src/demo.js";
import { registerIntelRoutes } from "../src/routes/intel.js";
import { registerAgentRoutes } from "../src/routes/agent.js";
import { registerBenchmarkRoutes } from "../src/routes/benchmarks.js";
import { registerMediaRoutes } from "../src/routes/media.js";

let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;
let temp: string | undefined;
afterEach(async () => {
  await app?.close(); ctx?.db.close();
  if (temp) fs.rmSync(temp, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

it("provides complete, persistent demo data and local interactions without external calls", async () => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-demo-"));
  const base = loadConfig();
  ctx = createContext({ ...base, demo: true, dataDir: temp, dbPath: path.join(temp, "demo.db"), datax: { ...base.datax, apiKey: "" }, agent: { ...base.agent, apiKey: "" } });
  const personas = ctx.core.personas.list();
  expect(personas).toHaveLength(2);
  for (const persona of personas) {
    expect(ctx.core.benchmarks.list(persona.id)).toHaveLength(4);
    expect(ctx.core.accounts.list(persona.id)).toHaveLength(2);
    expect(ctx.core.recommendations.list(persona.id)).toHaveLength(12);
    expect(ctx.core.library.list(persona.id)).toHaveLength(6);
  }
  const before = ctx.core.library.list(personas[0]!.id)[0]!;
  ctx.core.library.update(before.id, { notes: "development note" });
  seedDemo(ctx.db, temp);
  expect(ctx.core.library.list(personas[0]!.id).find((item) => item.id === before.id)?.notes).toBe("development note");
  expect(ctx.core.archive.calls({})).toHaveLength(8);
  expect(ctx.core.archive.media({})).toHaveLength(24);
  const externalFetch = vi.fn(() => { throw new Error("external requests are disabled in this test"); });
  vi.stubGlobal("fetch", externalFetch);
  app = Fastify({ logger: false });
  registerIntelRoutes(app, ctx); registerAgentRoutes(app, ctx); registerBenchmarkRoutes(app, ctx); registerMediaRoutes(app, ctx);
  const id = personas[0]!.id;
  const discovered = await app.inject({ method: "POST", url: `/api/personas/${id}/discover`, payload: {} });
  expect(discovered.statusCode).toBe(200);
  expect(discovered.json().recommendations).toBe(12);
  const benchmark = ctx.core.benchmarks.list(id)[0]!;
  expect((await app.inject({ method: "POST", url: `/api/benchmarks/${benchmark.id}/sync` })).statusCode).toBe(200);
  expect((await app.inject({ method: "POST", url: `/api/personas/${id}/benchmarks/refresh` })).statusCode).toBe(200);
  const added = await app.inject({ method: "POST", url: `/api/personas/${id}/benchmarks`, payload: { platform: "douyin", id: "new-demo-account", sync: true } });
  expect(added.statusCode).toBe(201);
  expect(added.json().demo).toBe(true);
  const post = ctx.core.recommendations.list(id)[0]!.post!;
  const media = await app.inject({ method: "POST", url: "/api/media/archive", payload: { platform: post.platform, postId: post.postId } });
  expect(media.statusCode).toBe(200);
  expect(media.json().mime).toBe("image/svg+xml");
  const chat = await app.inject({ method: "POST", url: "/api/agent/chat", payload: { personaId: id, messages: [{ role: "user", content: "今天写什么" }] } });
  expect(chat.statusCode).toBe(200);
  expect(chat.body).toContain("event: done");
  expect(chat.body).toContain("本地样例数据");
  expect(externalFetch).not.toHaveBeenCalled();
});
