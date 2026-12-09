import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ownAccountInputSchema,
  personaInputSchema,
  personaUpdateSchema,
} from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const idParams = z.object({ id: z.string().min(1) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError(400, "invalid request", result.error.issues);
  }
  return result.data;
}

export function registerPersonaRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.get("/api/personas", async (request) => {
    const query = request.query as { includeArchived?: string };
    return { items: ctx.core.personas.list(query.includeArchived === "1") };
  });

  app.post("/api/personas", async (request, reply) => {
    const input = parse(personaInputSchema, request.body);
    const persona = ctx.core.personas.create(input);
    return reply.status(201).send(persona);
  });

  app.get("/api/personas/:id", async (request) => {
    const { id } = parse(idParams, request.params);
    const persona = ctx.core.personas.get(id);
    if (!persona) notFound(`persona not found: ${id}`);
    return persona;
  });

  app.patch("/api/personas/:id", async (request) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const patch = parse(personaUpdateSchema, request.body);
    return ctx.core.personas.update(id, patch);
  });

  app.delete("/api/personas/:id", async (request, reply) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    ctx.core.personas.archive(id);
    return reply.status(204).send();
  });

  app.post("/api/personas/:id/restore", async (request) => {
    const { id } = parse(idParams, request.params);
    const restored = ctx.core.personas.restore(id);
    if (!restored) notFound(`persona not found: ${id}`);
    return restored;
  });

  app.get("/api/personas/:id/context", async (request) => {
    const { id } = parse(idParams, request.params);
    const context = ctx.core.personas.context(id);
    if (!context) notFound(`persona not found: ${id}`);
    return context;
  });

  app.get("/api/personas/:id/accounts", async (request) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    return { items: ctx.core.accounts.list(id) };
  });

  app.post("/api/personas/:id/accounts", async (request, reply) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const input = parse(ownAccountInputSchema, request.body);
    try {
      const account = ctx.core.accounts.add(id, input);
      return reply.status(201).send(account);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed/i.test(message)) {
        throw new HttpError(409, "同平台下该 UID 账号已存在");
      }
      throw error;
    }
  });

  app.delete("/api/accounts/:id", async (request, reply) => {
    const { id } = parse(idParams, request.params);
    ctx.core.accounts.remove(id);
    return reply.status(204).send();
  });

  app.patch("/api/accounts/:id", async (request) => {
    const { id } = parse(idParams, request.params);
    const body = z
      .object({
        personaId: z.string().min(1),
        displayName: z.string().trim().max(80).optional(),
        uid: z.string().trim().max(120).optional(),
        chromePort: z.number().int().min(1024).max(65535).nullable().optional(),
        chromeProfile: z.string().trim().max(500).nullable().optional(),
        enabled: z.boolean().optional(),
      })
      .parse(request.body);
    const account = ctx.core.repositories.accounts.get(id);
    if (!account || account.personaId !== body.personaId)
      throw new HttpError(404, "账号不存在或不属于当前画像");
    const { personaId: _personaId, ...patch } = body;
    try {
      return ctx.core.repositories.accounts.update(id, patch);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed/i.test(message)) {
        throw new HttpError(409, "同平台下该 UID 账号已存在");
      }
      throw error;
    }
  });

  app.get("/api/personas/:id/posts", async (request) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const query = request.query as { limit?: string; platform?: string };
    const limit = Math.min(Math.max(Number(query.limit ?? 100), 1), 500);
    const platform = query.platform as Parameters<
      typeof ctx.core.posts.listByPersona
    >[2];
    return { items: ctx.core.posts.listByPersona(id, limit, platform) };
  });
}
