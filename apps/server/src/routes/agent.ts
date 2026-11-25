import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const chatBody = z.object({
  personaId: z.string().min(1),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .min(1),
});

export function registerAgentRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post("/api/agent/chat", async (request, reply) => {
    const parsed = chatBody.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "invalid chat request", parsed.error.issues);
    const { personaId, messages } = parsed.data;
    if (!ctx.core.personas.get(personaId)) notFound(`persona not found: ${personaId}`);
    if (!ctx.agent.configured) {
      throw new HttpError(503, "Agent 未配置：请在 .env 设置 AGENT_PROVIDER / AGENT_MODEL / AGENT_API_KEY");
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const send = (event: string, data: unknown) => {
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const controller = new AbortController();
    request.raw.on("close", () => controller.abort());

    try {
      await ctx.agent.run({
        personaId,
        messages,
        signal: controller.signal,
        onEvent: (event) => send(event.type, event),
      });
    } catch (error) {
      send("error", { type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      raw.end();
    }
  });
}
