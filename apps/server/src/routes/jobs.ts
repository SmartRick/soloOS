import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { platformSchema } from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const personaParams = z.object({ personaId: z.string().min(1) });
const jobParams = z.object({ id: z.string().min(1) });
const listQuery = z.object({
  personaId: z.string().min(1).optional(),
  status: z
    .enum(["pending", "running", "done", "failed", "cancelled"])
    .optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
});
const discoverBody = z.object({
  platforms: z.array(platformSchema).max(9).optional(),
});
const syncBody = z.object({
  benchmarkId: z.number().int().positive(),
});
const importBody = z.object({
  url: z.string().trim().min(1).max(4000),
  target: z.enum(["library", "benchmark", "both"]).default("library"),
  title: z.string().trim().max(200).optional(),
  notes: z.string().max(20000).optional(),
  angle: z.string().max(1000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  folderId: z.number().int().positive().optional(),
  folderName: z.string().trim().max(40).optional(),
  sync: z.boolean().optional(),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(400, "invalid request", result.error.issues);
  return result.data;
}

export function registerJobRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get("/api/jobs", async (request) => {
    const query = parse(listQuery, request.query);
    if (query.personaId && !ctx.core.personas.get(query.personaId))
      notFound(`persona not found: ${query.personaId}`);
    return {
      items: ctx.core.jobs.list({
        personaId: query.personaId,
        status: query.status,
        limit: query.limit,
      }),
    };
  });

  app.get("/api/jobs/:id", async (request) => {
    const { id } = parse(jobParams, request.params);
    const job = ctx.core.jobs.get(id);
    if (!job) notFound(`job not found: ${id}`);
    return job;
  });

  app.post("/api/jobs/:id/cancel", async (request) => {
    const { id } = parse(jobParams, request.params);
    const job = ctx.core.jobs.get(id);
    if (!job) notFound(`job not found: ${id}`);
    if (["done", "failed", "cancelled"].includes(job.status))
      throw new HttpError(400, `任务已结束：${job.status}`);
    ctx.jobRunner.cancel(id);
    return ctx.core.jobs.get(id);
  });

  app.post("/api/jobs/:id/retry", async (request) => {
    const { id } = parse(jobParams, request.params);
    const job = ctx.core.jobs.get(id);
    if (!job) notFound(`job not found: ${id}`);
    if (!["failed", "cancelled"].includes(job.status))
      throw new HttpError(400, `只有失败或取消的任务可以重试：${job.status}`);
    return ctx.core.jobs.retry(id);
  });

  app.post("/api/personas/:personaId/jobs/discover", async (request, reply) => {
    const { personaId } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    const body = parse(discoverBody, request.body ?? {});
    const job = ctx.core.jobs.create({
      type: "persona.discover",
      personaId,
      payload: { personaId, platforms: body.platforms },
    });
    return reply.status(202).send({ job });
  });

  app.post(
    "/api/personas/:personaId/jobs/refresh-benchmarks",
    async (request, reply) => {
      const { personaId } = parse(personaParams, request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      const job = ctx.core.jobs.create({
        type: "persona.benchmarks.refresh",
        personaId,
        payload: { personaId },
      });
      return reply.status(202).send({ job });
    },
  );

  app.post("/api/personas/:personaId/jobs/sync-benchmark", async (request, reply) => {
    const { personaId } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    const body = parse(syncBody, request.body);
    const benchmark = ctx.core.benchmarks
      .list(personaId)
      .find((item) => item.id === body.benchmarkId);
    if (!benchmark)
      throw new HttpError(404, "对标账号不存在或不属于当前画像");
    const job = ctx.core.jobs.create({
      type: "benchmark.sync",
      personaId,
      payload: { personaId, benchmarkId: body.benchmarkId },
    });
    return reply.status(202).send({ job });
  });

  app.post("/api/personas/:personaId/jobs/import", async (request, reply) => {
    const { personaId } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    const body = parse(importBody, request.body);
    const job = ctx.core.jobs.create({
      type: "content.import",
      personaId,
      payload: { personaId, ...body },
    });
    return reply.status(202).send({ job });
  });
}
