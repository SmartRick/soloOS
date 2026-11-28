import { afterEach, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext, type AppContext } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import { HttpError } from "../src/http.js";
import { registerJobRoutes } from "../src/routes/jobs.js";

let ctx: AppContext | undefined;
let dir: string | undefined;
let app: FastifyInstance | undefined;

afterEach(async () => {
  ctx?.jobRunner.stop();
  await app?.close();
  ctx?.db.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  ctx = undefined;
  dir = undefined;
  app = undefined;
});

function makeContext() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-jobs-"));
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo: true,
    dataDir: dir,
    dbPath: path.join(dir, "demo.db"),
    datax: { ...base.datax, apiKey: "" },
    agent: { ...base.agent, apiKey: "" },
  });
  return ctx;
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("job timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

it("claims, completes, fails and retries jobs", () => {
  const context = makeRepoContext();
  const created = context.core.jobs.create({
      type: "test.echo",
      personaId: "demo-creator",
      payload: { value: 7 },
    });
    expect(created.status).toBe("pending");
    const claimed = context.core.jobs.claimNext();
    expect(claimed).toMatchObject({
      id: created.id,
      status: "running",
      attempts: 1,
    });
    expect(context.core.jobs.claimNext()).toBeNull();
    const done = context.core.jobs.complete(created.id, { ok: true });
    expect(done).toMatchObject({ status: "done", result: { ok: true } });

    const failing = context.core.jobs.create({
      type: "test.fail",
      personaId: "demo-creator",
    });
    context.core.jobs.claimNext();
    const retry = context.core.jobs.fail(failing.id, "temporary", {
      maxAttempts: 2,
      retryAfter: "2000-01-01T00:00:00.000Z",
    });
    expect(retry).toMatchObject({ status: "pending", attempts: 1 });
    context.core.jobs.claimNext();
    const failed = context.core.jobs.fail(failing.id, "permanent", {
      maxAttempts: 2,
    });
    expect(failed).toMatchObject({ status: "failed", attempts: 2 });
  expect(context.core.jobs.retry(failing.id)).toMatchObject({
    status: "pending",
    attempts: 0,
  });
});

it("runs queued jobs and marks cancellation", async () => {
  const context = makeContext();
  context.jobRunner.start();
  let release!: () => void;
  context.jobRunner.register(
    "test.echo",
    async (payload) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { echo: payload.value };
    },
  );
  const job = context.core.jobs.create({
    type: "test.echo",
    personaId: "demo-creator",
    payload: { value: "done" },
  });
  await context.jobRunner.tick();
  await waitFor(
    () => context.core.jobs.get(job.id)?.status === "running",
    1000,
  );
  release();
  await waitFor(
    () => context.core.jobs.get(job.id)?.status === "done",
    2000,
  );
  expect(context.core.jobs.get(job.id)?.result).toEqual({ echo: "done" });

  let aborted!: () => void;
  context.jobRunner.register(
    "test.block",
    async (_payload, signal) => {
      await new Promise<void>((resolve, reject) => {
        aborted = resolve;
        signal.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      });
      return {};
    },
  );
  const blocking = context.core.jobs.create({
    type: "test.block",
    personaId: "demo-creator",
  });
  await context.jobRunner.tick();
  await waitFor(
    () => context.core.jobs.get(blocking.id)?.status === "running",
    1000,
  );
  context.jobRunner.cancel(blocking.id);
  aborted();
  await waitFor(
    () => context.core.jobs.get(blocking.id)?.status === "cancelled",
    2000,
  );
});

it("enqueues and lists jobs through the API", async () => {
  const context = makeContext();
  app = Fastify({ logger: false });
  app.setErrorHandler((error, _request, reply) =>
    reply
      .code(error instanceof HttpError ? error.statusCode : 400)
      .send({ message: (error as Error).message }),
  );
  registerJobRoutes(app, context);
  const created = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/jobs/discover",
    payload: { platforms: ["douyin"] },
  });
  expect(created.statusCode).toBe(202);
  const job = created.json().job;
  expect(job).toMatchObject({
    type: "persona.discover",
    personaId: "demo-creator",
    status: "pending",
  });
  const listed = await app.inject({
    url: "/api/jobs?personaId=demo-creator&status=pending",
  });
  expect(listed.statusCode).toBe(200);
  expect(listed.json().items.map((item: { id: string }) => item.id)).toContain(
    job.id,
  );
  const cancelled = await app.inject({
    method: "POST",
    url: "/api/jobs/" + job.id + "/cancel",
  });
  expect(cancelled.statusCode).toBe(200);
  expect(cancelled.json()).toMatchObject({ status: "cancelled" });
});

function makeRepoContext(): AppContext {
  return makeContext();
}
