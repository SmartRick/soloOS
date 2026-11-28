import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ConversationRepository } from "@maitian/db";
import type { AppContext } from "../context.js";
import { HttpError } from "../http.js";

const params = z.object({ personaId: z.string().min(1), id: z.uuid().optional() });
const bodySchema = z.object({
  revision: z.number().int().nonnegative(),
  messages: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        role: z.enum(["user", "assistant"]),
        content: z.string().max(100_000),
        images: z.array(z.string().max(12_000_000)).max(6).optional(),
        createdAt: z.iso.datetime(),
      }),
    )
    .max(500),
});
export function registerConversationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const repo = new ConversationRepository(ctx.db);
  const scope = (raw: unknown) => { const value = params.parse(raw); if (!ctx.core.personas.get(value.personaId)) throw new HttpError(404, `persona not found: ${value.personaId}`); return value; };
  const owned = (personaId: string, id?: string) => { const row = id ? repo.get(id) : null; if (!row || row.personaId !== personaId) throw new HttpError(404, "对话不存在"); return row; };
  app.get("/api/personas/:personaId/conversations", async (request) => { const { personaId } = scope(request.params); return { items: repo.list(personaId) }; });
  app.post("/api/personas/:personaId/conversations", async (request, reply) => { const { personaId } = scope(request.params); return reply.code(201).send(repo.create(personaId)); });
  app.get("/api/personas/:personaId/conversations/:id", async (request) => { const { personaId, id } = scope(request.params); return owned(personaId, id); });
  app.patch("/api/personas/:personaId/conversations/:id", async (request) => {
    const { personaId, id } = scope(request.params); owned(personaId, id);
    const body = bodySchema.parse(request.body);
    const saved = repo.save(id!, body.messages, body.revision);
    if (!saved) throw new HttpError(409, "对话已更新，请重新打开后继续。");
    return saved;
  });
  app.delete("/api/personas/:personaId/conversations/:id", async (request, reply) => { const { personaId, id } = scope(request.params); owned(personaId, id); repo.remove(id!); return reply.code(204).send(); });
}
