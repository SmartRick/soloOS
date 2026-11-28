import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const chatBody = z.object({
  personaId: z.string().min(1),
  contentId: z.number().int().positive().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
        images: z.array(z.string().max(12_000_000)).max(6).optional(),
        references: z
          .array(
            z.object({
              type: z.enum(["benchmark", "library", "post"]),
              id: z.string().max(120),
              label: z.string().max(200).optional(),
            }),
          )
          .max(20)
          .optional(),
      }),
    )
    .min(1),
});

export function registerAgentRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.post("/api/agent/chat", async (request, reply) => {
    const parsed = chatBody.safeParse(request.body);
    if (!parsed.success)
      throw new HttpError(400, "invalid chat request", parsed.error.issues);
    const { personaId, messages, contentId } = parsed.data;
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    if (ctx.config.demo) {
      const persona = ctx.core.personas.get(personaId)!;
      const items = ctx.core.recommendations.list(personaId).slice(0, 3);
      const text = `这是「${persona.name}」的演示回答，内容来自本地样例数据。\n\n${items.map((item, index) => `${index + 1}. **${item.post?.title ?? "演示内容"}**\n   ${item.reasons.map((reason) => reason.label).join("；")}。`).join("\n\n")}\n\n可以把喜欢的内容存入内容库，再补充自己的案例和素材。演示对话不会调用模型或产生费用。`;
      return reply
        .type("text/event-stream; charset=utf-8")
        .header("cache-control", "no-cache")
        .send(
          `event: text\ndata: ${JSON.stringify({ type: "text", text })}\n\nevent: done\ndata: ${JSON.stringify({ type: "done", text })}\n\n`,
        );
    }
    if (!ctx.agent.configured) {
      throw new HttpError(
        503,
        "Agent 未配置：请在 .env 设置 AGENT_PROVIDER / AGENT_MODEL / AGENT_API_KEY",
      );
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    let errorSent = false;
    const send = (event: string, data: unknown) => {
      if (raw.destroyed || raw.writableEnded) return;
      if (event === "error") errorSent = true;
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const controller = new AbortController();
    raw.on("close", () => {
      if (!raw.writableEnded) controller.abort();
    });

    try {
      await ctx.agent.run({
        personaId,
        messages,
        contentId,
        signal: controller.signal,
        onEvent: (event) => send(event.type, event),
      });
    } catch (error) {
      if (!errorSent)
        send("error", {
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
    } finally {
      raw.end();
    }
  });
}
