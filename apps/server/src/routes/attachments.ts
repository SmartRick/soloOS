import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ConversationRepository } from "@maitian/db";
import { AttachmentQuotaError } from "@maitian/core";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const params = z.object({
  personaId: z.string().min(1),
  conversationId: z.string().min(1),
});
const attachmentParams = z.object({
  personaId: z.string().min(1),
  attachmentId: z.string().min(1),
});
const body = z.object({
  dataUrl: z.string().min(1).max(12_000_000),
  name: z.string().max(200).optional(),
});

export function registerAttachmentRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const conversations = new ConversationRepository(ctx.db);

  app.post(
    "/api/personas/:personaId/conversations/:conversationId/attachments",
    async (request, reply) => {
      const { personaId, conversationId } = params.parse(request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      const conversation = conversations.get(conversationId);
      if (!conversation || conversation.personaId !== personaId)
        notFound("对话不存在或不属于当前画像");
      if (!ctx.core.attachments)
        throw new HttpError(503, "附件存储未配置");
      const input = body.safeParse(request.body);
      if (!input.success)
        throw new HttpError(400, "invalid attachment", input.error.issues);
      try {
        const saved = ctx.core.attachments.saveDataUrl({
          personaId,
          conversationId,
          dataUrl: input.data.dataUrl,
          name: input.data.name,
        });
        const { path: _path, ...safe } = saved;
        return reply.status(201).send(safe);
      } catch (error) {
        if (error instanceof AttachmentQuotaError)
          throw new HttpError(413, error.message);
        throw error;
      }
    },
  );

  app.get(
    "/api/personas/:personaId/attachments/:attachmentId/file",
    async (request, reply) => {
      const { personaId, attachmentId } = attachmentParams.parse(
        request.params,
      );
      const attachment = ctx.core.attachments?.get(attachmentId, personaId);
      if (!attachment || !fs.existsSync(attachment.path))
        throw new HttpError(404, "附件不存在");
      return reply
        .header("cache-control", "private, max-age=86400")
        .header("content-type", attachment.mime || "application/octet-stream")
        .send(fs.createReadStream(attachment.path));
    },
  );

  app.get(
    "/api/personas/:personaId/attachments/usage",
    async (request) => {
      const { personaId } = z
        .object({ personaId: z.string().min(1) })
        .parse(request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      const usage = ctx.core.attachments?.usage(personaId) ?? {
        count: 0,
        bytes: 0,
      };
      return {
        ...usage,
        limitBytes: ctx.config.attachments.maxTotalBytes,
      };
    },
  );
}
