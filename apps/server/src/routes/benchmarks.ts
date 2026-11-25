import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { benchmarkInputSchema } from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const idParams = z.object({ id: z.string().min(1) });
const benchmarkIdParams = z.object({ id: z.coerce.number().int().positive() });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "invalid request", result.error.issues);
  return result.data;
}

export function registerBenchmarkRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get("/api/personas/:id/benchmarks", async (request) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    return { items: ctx.core.benchmarks.list(id) };
  });

  app.post("/api/personas/:id/benchmarks", async (request, reply) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const input = parse(benchmarkInputSchema, request.body);
    const result = await ctx.core.benchmarks.add(id, input);
    return reply.status(201).send(result);
  });

  app.post("/api/benchmarks/:id/sync", async (request) => {
    const { id } = parse(benchmarkIdParams, request.params);
    return ctx.core.benchmarks.sync(id);
  });

  app.delete("/api/benchmarks/:id", async (request, reply) => {
    const { id } = parse(benchmarkIdParams, request.params);
    ctx.core.benchmarks.remove(id);
    return reply.status(204).send();
  });

  app.post("/api/personas/:id/benchmarks/refresh", async (request) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    return { results: await ctx.core.benchmarks.refreshPersona(id) };
  });
}
