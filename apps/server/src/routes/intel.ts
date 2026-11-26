import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Platform } from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const personaParams = z.object({ id: z.string().min(1) });
const recommendationParams = z.object({
  id: z.coerce.number().int().positive(),
});
const discoverBody = z.object({
  platforms: z
    .array(
      z.enum([
        "xiaohongshu",
        "douyin",
        "bilibili",
        "kuaishou",
        "channels",
        "youtube",
        "x",
        "instagram",
        "threads",
      ]),
    )
    .optional(),
});
const statusBody = z.object({
  status: z.enum(["new", "seen", "saved", "ignored"]),
});

export function registerIntelRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.post("/api/personas/:id/discover", async (request) => {
    const parsed = personaParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid persona id");
    if (!ctx.core.personas.get(parsed.data.id))
      notFound(`persona not found: ${parsed.data.id}`);
    const body = discoverBody.safeParse(request.body ?? {});
    if (!body.success)
      throw new HttpError(400, "invalid discover request", body.error.issues);
    if (ctx.config.demo) {
      const items = ctx.core.recommendations.list(parsed.data.id);
      const recommended = await ctx.core.discovery.recommend(parsed.data.id);
      return {
        collected: items.length,
        recommendations: recommended.length,
        day: new Intl.DateTimeFormat("sv-SE", {
          timeZone: "Asia/Shanghai",
        }).format(new Date()),
        sources: ["本地演示数据"],
      };
    }
    return ctx.core.discovery.collect(
      parsed.data.id,
      (body.data.platforms ?? ["douyin", "xiaohongshu"]) as Platform[],
    );
  });

  app.get("/api/personas/:id/recommendations", async (request) => {
    const parsed = personaParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid persona id");
    if (!ctx.core.personas.get(parsed.data.id))
      notFound(`persona not found: ${parsed.data.id}`);
    const query = request.query as { day?: string };
    const days = ctx.core.recommendations.days(parsed.data.id);
    return {
      items: ctx.core.recommendations.list(parsed.data.id, query.day),
      days,
      day: query.day || days[0] || "",
    };
  });

  app.patch("/api/recommendations/:id", async (request) => {
    const parsed = recommendationParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid recommendation id");
    const body = statusBody.safeParse(request.body);
    if (!body.success) throw new HttpError(400, "invalid status");
    if (!ctx.core.recommendations.get(parsed.data.id))
      notFound("推荐内容不存在");
    ctx.core.recommendations.setStatus(parsed.data.id, body.data.status);
    return ctx.core.recommendations.get(parsed.data.id);
  });
}
