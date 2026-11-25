import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { benchmarkInputSchema } from "@maitian/shared";
import { resolvePlatformFromUrl } from "@maitian/datax";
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
    if (ctx.config.demo) {
      const platform = input.platform ?? resolvePlatformFromUrl(input.url ?? "");
      if (!platform) throw new HttpError(400, "请选择演示账号的平台");
      const benchmark = ctx.core.repositories.benchmarks.add({ personaId: id, platform,
        authorId: input.id || input.url || `demo-${Date.now()}`, name: input.name || "新建演示账号",
        url: input.url || "https://example.com", followers: 12837, tier: "micro", tags: input.tags, note: input.note });
      return reply.status(201).send({ benchmark, synced: false, demo: true });
    }
    const result = await ctx.core.benchmarks.add(id, input);
    return reply.status(201).send(result);
  });

  app.post("/api/benchmarks/:id/sync", async (request) => {
    const { id } = parse(benchmarkIdParams, request.params);
    if (ctx.config.demo) {
      const benchmark = ctx.core.repositories.benchmarks.get(id);
      if (!benchmark) notFound(`benchmark not found: ${id}`);
      return { benchmark, demo: true };
    }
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
    if (ctx.config.demo) return { results: ctx.core.benchmarks.list(id).map((benchmark) => ({ benchmark, demo: true })) };
    return { results: await ctx.core.benchmarks.refreshPersona(id) };
  });
}
