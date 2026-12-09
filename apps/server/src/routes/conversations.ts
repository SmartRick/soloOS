import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ConversationRepository } from "@maitian/db";
import {
  agentCardSchema,
  agentMessagePartSchema,
  agentReferenceSchema,
} from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError } from "../http.js";

const params = z.object({ personaId: z.string().min(1), id: z.uuid().optional() });
const bodySchema = z.object({
  revision: z.number().int().nonnegative().optional(),
  title: z.string().trim().min(1).max(60).optional(),
  messages: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        role: z.enum(["user", "assistant"]),
        content: z.string().max(100_000),
        images: z.array(z.string().max(12_000_000)).max(6).optional(),
        references: z.array(agentReferenceSchema).max(20).optional(),
        cards: z.array(agentCardSchema).max(24).optional(),
        parts: z.array(agentMessagePartSchema).max(200).optional(),
        status: z.enum(["running", "done", "error", "cancelled"]).optional(),
        createdAt: z.iso.datetime(),
      }),
    )
    .max(500)
    .optional(),
});
export function registerConversationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const repo = new ConversationRepository(ctx.db);
  const scope = (raw: unknown) => { const value = params.parse(raw); if (!ctx.core.personas.get(value.personaId)) throw new HttpError(404, `persona not found: ${value.personaId}`); return value; };
  const owned = (personaId: string, id?: string) => { const row = id ? repo.get(id) : null; if (!row || row.personaId !== personaId) throw new HttpError(404, "对话不存在"); return row; };
  app.get("/api/personas/:personaId/conversations", async (request) => { const { personaId } = scope(request.params); return { items: repo.list(personaId) }; });
  app.post("/api/personas/:personaId/conversations", async (request, reply) => { const { personaId } = scope(request.params); return reply.code(201).send(repo.create(personaId)); });
  app.get("/api/personas/:personaId/conversations/:id", async (request) => {
    const { personaId, id } = scope(request.params);
    return ctx.activeRuns.reconcileConversation(owned(personaId, id));
  });
  app.post(
    "/api/personas/:personaId/conversations/:id/cards/answer",
    async (request) => {
      const parsedParams = z
        .object({
          personaId: z.string().min(1),
          id: z.uuid(),
        })
        .parse(request.params);
      if (!ctx.core.personas.get(parsedParams.personaId)) {
        throw new HttpError(404, `persona not found: ${parsedParams.personaId}`);
      }
      const batchBody = z
        .object({
          answers: z
            .array(
              z.object({
                cardId: z.string().min(1).max(120),
                selectedIds: z.array(z.string().max(80)).max(12),
                selectedLabels: z.array(z.string().max(200)).max(12),
                customText: z.string().max(500).optional(),
                answeredAt: z.string().max(40).optional(),
              }),
            )
            .min(1)
            .max(24),
        })
        .parse(request.body ?? {});
      const nowIso = new Date().toISOString();
      const updated = ctx.activeRuns.answerChoiceCards(
        parsedParams.personaId,
        parsedParams.id,
        batchBody.answers.map((item) => ({
          cardId: item.cardId,
          selectedIds: item.selectedIds,
          selectedLabels: item.selectedLabels,
          ...(item.customText ? { customText: item.customText } : {}),
          answeredAt: item.answeredAt || nowIso,
        })),
      );
      if (!updated) throw new HttpError(404, "对话不存在");
      return updated;
    },
  );
  app.post(
    "/api/personas/:personaId/conversations/:id/cards/:cardId/answer",
    async (request) => {
      const parsedParams = z
        .object({
          personaId: z.string().min(1),
          id: z.uuid(),
          cardId: z.string().min(1).max(120),
        })
        .parse(request.params);
      if (!ctx.core.personas.get(parsedParams.personaId)) {
        throw new HttpError(404, `persona not found: ${parsedParams.personaId}`);
      }
      const answerBody = z
        .object({
          selectedIds: z.array(z.string().max(80)).max(12),
          selectedLabels: z.array(z.string().max(200)).max(12),
          customText: z.string().max(500).optional(),
          answeredAt: z.string().max(40).optional(),
        })
        .parse(request.body ?? {});
      const updated = ctx.activeRuns.answerChoiceCard(
        parsedParams.personaId,
        parsedParams.id,
        parsedParams.cardId,
        {
          selectedIds: answerBody.selectedIds,
          selectedLabels: answerBody.selectedLabels,
          ...(answerBody.customText ? { customText: answerBody.customText } : {}),
          answeredAt: answerBody.answeredAt || new Date().toISOString(),
        },
      );
      if (!updated) throw new HttpError(404, "对话不存在");
      return updated;
    },
  );
  app.patch("/api/personas/:personaId/conversations/:id", async (request) => {
    const { personaId, id } = scope(request.params); owned(personaId, id);
    const body = bodySchema.parse(request.body);
    if (body.messages === undefined) {
      if (!body.title) throw new HttpError(400, "请提供标题或消息内容");
      const renamed = repo.rename(id!, body.title);
      if (!renamed) throw new HttpError(404, "对话不存在");
      return renamed;
    }
    if (body.revision === undefined) throw new HttpError(400, "缺少 revision");
    const saved = repo.save(id!, body.messages, body.revision, body.title);
    if (!saved) throw new HttpError(409, "对话已更新，请重新打开后继续。");
    return saved;
  });
  app.delete("/api/personas/:personaId/conversations/:id", async (request, reply) => { const { personaId, id } = scope(request.params); owned(personaId, id); repo.remove(id!); return reply.code(204).send(); });
}
