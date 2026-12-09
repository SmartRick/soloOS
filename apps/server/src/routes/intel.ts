import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Platform } from "@maitian/shared";
import { enqueueMissingRecommendationAnalyses } from "../content-ai.js";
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
  autoAnalyze: z.boolean().optional(),
});
const batchAnalyzeBody = z.object({
  ids: z.array(z.number().int().positive()).max(50).optional(),
  day: z.string().max(20).optional(),
  force: z.boolean().optional(),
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
      const day = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Shanghai",
      }).format(new Date());
      const analyzed =
        body.data.autoAnalyze !== false
          ? enqueueMissingRecommendationAnalyses(ctx, parsed.data.id, { day })
          : { queued: 0, completedNow: 0, skipped: 0, total: 0, jobIds: [] };
      return {
        collected: items.length,
        recommendations: recommended.length,
        day,
        sources: ["本地演示数据"],
        analyzed,
      };
    }
    const defaultPlatforms =
      body.data.platforms?.length
        ? body.data.platforms
        : ctx.core.schedules.ensure(parsed.data.id).platforms;
    const result = await ctx.core.discovery.collect(
      parsed.data.id,
      (defaultPlatforms.length
        ? defaultPlatforms
        : ["douyin", "xiaohongshu"]) as Platform[],
    );
    const analyzed =
      body.data.autoAnalyze !== false
        ? enqueueMissingRecommendationAnalyses(ctx, parsed.data.id, {
            day: result.day,
          })
        : { queued: 0, completedNow: 0, skipped: 0, total: 0, jobIds: [] };
    return { ...result, analyzed };
  });

  app.post("/api/personas/:id/recommendations/analyze-batch", async (request) => {
    const parsed = personaParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid persona id");
    if (!ctx.core.personas.get(parsed.data.id))
      notFound(`persona not found: ${parsed.data.id}`);
    const body = batchAnalyzeBody.safeParse(request.body ?? {});
    if (!body.success)
      throw new HttpError(400, "invalid batch analyze request", body.error.issues);
    if (!ctx.config.demo && !ctx.agent.configured && !ctx.datax.configured) {
      throw new HttpError(
        503,
        "请先在「系统与集成 → AI 与数据集成」配置 AI 多模态模型（或 DataXAPI）后再执行批量解析。",
      );
    }
    return enqueueMissingRecommendationAnalyses(ctx, parsed.data.id, body.data);
  });

  app.get("/api/personas/:id/recommendations", async (request) => {
    const parsed = personaParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid persona id");
    if (!ctx.core.personas.get(parsed.data.id))
      notFound(`persona not found: ${parsed.data.id}`);
    const query = request.query as { day?: string };
    const days = ctx.core.recommendations.days(parsed.data.id);
    const rawItems = ctx.core.recommendations.list(parsed.data.id, query.day);
    const recentJobs = ctx.core.jobs.list({
      personaId: parsed.data.id,
      limit: 200,
    });
    const jobByKey = new Map<string, string>();
    for (const job of recentJobs) {
      if (
        job.type !== "content.transcript" &&
        job.type !== "content.transcript_poll"
      ) {
        continue;
      }
      const key = `${job.payload.platform}:${job.payload.postId}`;
      if (!jobByKey.has(key)) jobByKey.set(key, job.status);
    }
    const items = rawItems.map((row) => {
      const analysis = ctx.core.analysis.get(row.platform, row.postId);
      const key = `${row.platform}:${row.postId}`;
      const jobStatus = jobByKey.get(key);
      const analysisStatus: "done" | "running" | "failed" | "none" =
        jobStatus === "pending" || jobStatus === "running"
          ? "running"
          : analysis &&
              (analysis.transcript.trim() ||
                Boolean(analysis.analysis?.summary))
            ? "done"
            : jobStatus === "failed"
              ? "failed"
              : "none";
      const analysisMode =
        typeof analysis?.analysis?.analysisMode === "string"
          ? analysis.analysis.analysisMode
          : undefined;
      return {
        ...row,
        analysisStatus,
        analysisMode,
      };
    });
    return {
      items,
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
