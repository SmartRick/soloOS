import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { platformSchema } from "@maitian/shared";
import {
  analyzePostSmart,
  extractPostGalleryUrls,
  getSavedRewrites,
  rewritePostWithAi,
} from "../content-ai.js";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const importBody = z.object({
  url: z.string().trim().min(1).max(4000),
  target: z.enum(["library", "benchmark", "both"]).default("library"),
  title: z.string().trim().max(200).optional(),
  notes: z.string().max(20000).optional(),
  angle: z.string().max(1000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  folderId: z.number().int().positive().optional(),
  folderName: z.string().trim().max(40).optional(),
  sync: z.boolean().optional(),
});

export function registerContentRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get(
    "/api/personas/:personaId/content/:platform/:postId",
    async (request) => {
      const { personaId, platform, postId } = z
        .object({
          personaId: z.string().min(1),
          platform: platformSchema,
          postId: z.string().min(1),
        })
        .parse(request.params);
      if (!ctx.core.posts.belongsToPersona(personaId, platform, postId))
        throw new HttpError(404, "内容不存在或不属于当前画像");
      const post = ctx.core.posts.get(platform, postId)!;
      const analysis = ctx.core.analysis.get(platform, postId);
      return {
        post,
        author: ctx.core.repositories.authors.get(platform, post.authorId),
        history: ctx.core.posts.history(platform, postId),
        snapshots: ctx.core.posts.snapshots(platform, postId, 30),
        media: ctx.core.archive.media({ platform, postId, limit: 50 }),
        galleryUrls: extractPostGalleryUrls(ctx, post),
        analysis,
        rewrites: getSavedRewrites(analysis),
        libraryItem: ctx.core.library.findBySource(
          personaId,
          platform,
          postId,
        ),
      };
    },
  );

  app.post(
    "/api/personas/:personaId/content/:platform/:postId/analyze",
    async (request, reply) => {
      const { personaId, platform, postId } = z
        .object({
          personaId: z.string().min(1),
          platform: platformSchema,
          postId: z.string().min(1),
        })
        .parse(request.params);
      if (!ctx.core.posts.belongsToPersona(personaId, platform, postId))
        throw new HttpError(404, "内容不存在或不属于当前画像");
      const post = ctx.core.posts.get(platform, postId)!;
      if (ctx.config.demo) {
        const res = await analyzePostSmart(ctx, personaId, post);
        if (!res.pending) {
          return reply.status(200).send({
            analysis: res.analysis,
            rewrites: getSavedRewrites(res.analysis),
            job: null,
          });
        }
      }
      const activeJobs = ctx.core.jobs
        .list({ personaId, limit: 50 })
        .filter(
          (item) =>
            (item.status === "pending" || item.status === "running") &&
            (item.type === "content.transcript" ||
              item.type === "content.transcript_poll") &&
            item.payload.platform === platform &&
            item.payload.postId === postId,
        );
      if (activeJobs[0]) return reply.status(200).send({ job: activeJobs[0] });
      const job = ctx.core.jobs.create({
        type: "content.transcript",
        personaId,
        payload: { personaId, platform, postId },
      });
      return reply.status(202).send({ job });
    },
  );

  app.get(
    "/api/personas/:personaId/content/:platform/:postId/analysis",
    async (request) => {
      const { personaId, platform, postId } = z
        .object({
          personaId: z.string().min(1),
          platform: platformSchema,
          postId: z.string().min(1),
        })
        .parse(request.params);
      if (!ctx.core.posts.belongsToPersona(personaId, platform, postId))
        throw new HttpError(404, "内容不存在或不属于当前画像");
      const job = ctx.core.jobs
        .list({ personaId, limit: 200 })
        .find(
          (item) =>
            (item.type === "content.transcript" ||
              item.type === "content.transcript_poll") &&
            item.payload.platform === platform &&
            item.payload.postId === postId,
        );
      const analysis = ctx.core.analysis.get(platform, postId);
      return {
        analysis,
        rewrites: getSavedRewrites(analysis),
        job: job ?? null,
      };
    },
  );

  app.post(
    "/api/personas/:personaId/content/:platform/:postId/rewrite",
    async (request) => {
      const { personaId, platform, postId } = z
        .object({
          personaId: z.string().min(1),
          platform: platformSchema,
          postId: z.string().min(1),
        })
        .parse(request.params);
      if (!ctx.core.posts.belongsToPersona(personaId, platform, postId))
        throw new HttpError(404, "内容不存在或不属于当前画像");
      const post = ctx.core.posts.get(platform, postId)!;
      const body = z
        .object({
          mode: z.enum(["generate", "refine"]).default("generate"),
          style: z
            .enum(["oral", "xhs", "tutorial", "story", "contrarian"])
            .optional(),
          targetPlatform: z.string().trim().max(40).optional(),
          instruction: z.string().max(4000).optional(),
          currentDraft: z
            .object({
              title: z.string().max(300),
              hook: z.string().max(1000).optional(),
              body: z.string().max(40000),
              tags: z.array(z.string().max(60)).max(20).optional(),
            })
            .optional(),
          history: z
            .array(
              z.object({
                role: z.enum(["user", "assistant"]),
                content: z.string().max(4000),
              }),
            )
            .max(16)
            .optional(),
        })
        .parse(request.body ?? {});
      try {
        return await rewritePostWithAi(ctx, personaId, post, body);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("配置 AI 模型")) throw new HttpError(503, msg);
        throw new HttpError(400, msg);
      }
    },
  );

  app.post(
    "/api/personas/:personaId/content/import",
    async (request, reply) => {
      const { personaId } = z
        .object({ personaId: z.string().min(1) })
        .parse(request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      const parsed = importBody.safeParse(request.body);
      if (!parsed.success)
        throw new HttpError(400, "invalid import request", parsed.error.issues);
      if (ctx.config.demo)
        throw new HttpError(
          503,
          "演示模式不调用 DataXAPI。请关闭演示并使用真实数据测试链接导入。",
        );
      try {
        return await ctx.core.content.importLink(personaId, parsed.data);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const name = error instanceof Error ? error.name : "";
        if (
          name === "DataXConfigError" ||
          name === "DataXBudgetError" ||
          name === "DataXApiError"
        )
          throw error;
        throw new HttpError(
          400,
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  );
}
