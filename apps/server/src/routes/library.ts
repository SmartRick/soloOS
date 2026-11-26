import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { libraryItemInputSchema, platformSchema } from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const personaParams = z.object({ id: z.string().min(1) });
const itemParams = z.object({ id: z.coerce.number().int().positive() });

const insightInput = z.object({
  personaId: z.string().min(1),
  kind: z.string().max(40).default("note"),
  statement: z.string().trim().min(1).max(2000),
  evidence: z.record(z.string(), z.unknown()).default({}),
  confidence: z.number().min(0).max(1).optional(),
  source: z.string().max(80).default("manual"),
});

const libraryPatch = z.object({
  status: z
    .enum(["inbox", "saved", "selected", "scripting", "used", "archived"])
    .optional(),
  title: z.string().max(200).optional(),
  angle: z.string().max(1000).optional(),
  notes: z.string().max(30000).optional(),
  tags: z.array(z.string().max(40)).max(30).optional(),
  episodeId: z.string().max(120).optional(),
  platform: platformSchema.nullable().optional(),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(400, "invalid request", result.error.issues);
  return result.data;
}

export function registerLibraryRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.patch("/api/personas/:personaId/library/:id", async (request) => {
    const { personaId, id } = z
      .object({
        personaId: z.string().min(1),
        id: z.coerce.number().int().positive(),
      })
      .parse(request.params);
    const item = ctx.core.library.get(id);
    if (!item || item.personaId !== personaId)
      throw new HttpError(404, "内容不存在或不属于当前画像");
    const patch = parse(libraryPatch, request.body);
    if (
      item.postId &&
      patch.platform !== undefined &&
      patch.platform !== item.platform
    )
      throw new HttpError(400, "来源平台不可修改");
    return ctx.core.library.update(id, patch);
  });
  app.get("/api/personas/:personaId/library/:id", async (request) => {
    const { personaId, id } = z
      .object({
        personaId: z.string().min(1),
        id: z.coerce.number().int().positive(),
      })
      .parse(request.params);
    const item = ctx.core.library.get(id);
    if (!item || item.personaId !== personaId)
      throw new HttpError(404, "内容不存在或不属于当前画像");
    return item;
  });
  app.get("/api/personas/:id/library", async (request) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const query = request.query as { status?: string; kind?: string };
    return { items: ctx.core.library.list(id, query.status, query.kind) };
  });

  app.post("/api/library", async (request, reply) => {
    const input = parse(libraryItemInputSchema, request.body);
    if (!ctx.core.personas.get(input.personaId))
      notFound(`persona not found: ${input.personaId}`);
    return reply.status(201).send(ctx.core.library.create(input));
  });

  app.patch("/api/library/:id", async (request) => {
    const { id } = parse(itemParams, request.params);
    const patch = parse(libraryPatch, request.body);
    const existing = ctx.core.library.get(id);
    if (
      existing?.postId &&
      patch.platform !== undefined &&
      patch.platform !== existing.platform
    )
      throw new HttpError(400, "来源平台不可修改");
    const item = ctx.core.library.update(id, patch);
    if (!item) notFound(`library item not found: ${id}`);
    return item;
  });

  app.get("/api/personas/:id/insights", async (request) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const query = request.query as { q?: string; limit?: string };
    const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
    return {
      items: query.q
        ? ctx.core.insights.search(id, query.q, limit)
        : ctx.core.insights.list(id, limit),
    };
  });

  app.post("/api/insights", async (request, reply) => {
    const input = parse(insightInput, request.body);
    if (!ctx.core.personas.get(input.personaId))
      notFound(`persona not found: ${input.personaId}`);
    return reply.status(201).send(
      ctx.core.insights.create({
        personaId: input.personaId,
        kind: input.kind,
        statement: input.statement,
        evidence: input.evidence,
        confidence: input.confidence,
        source: input.source,
      }),
    );
  });

  app.get("/api/personas/:id/runs", async (request) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    return { items: ctx.core.agentRuns.list(id) };
  });
}
