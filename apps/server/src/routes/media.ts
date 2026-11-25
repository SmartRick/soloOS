import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { platformSchema } from "@maitian/shared";
import type { DataXMedia } from "@maitian/datax";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const bodySchema = z.object({
  platform: platformSchema,
  postId: z.string().min(1).max(200),
  kind: z.enum(["video", "image"]).optional(),
});

function mediaCapability(platform: string, kind: "video" | "image"): string {
  if (platform === "douyin") return "douyin.videos.media.get";
  if (platform === "xiaohongshu") {
    return kind === "image" ? "xiaohongshu.notes.media.get" : "xiaohongshu.videos.media.get";
  }
  throw new HttpError(400, `暂不支持自动存档该平台的媒体: ${platform}`);
}

export function registerMediaRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post("/api/media/archive", async (request) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "invalid media request", parsed.error.issues);
    const { platform, postId } = parsed.data;
    const post = ctx.core.posts.get(platform, postId);
    if (!post) notFound(`post not found: ${platform}/${postId}`);
    if (ctx.config.demo) {
      const asset = ctx.core.archive.media({ platform, postId, limit: 1 })[0];
      if (!asset) notFound("演示内容没有附件");
      return asset;
    }
    const kind = parsed.data.kind ?? (post.type === "image" ? "image" : "video");
    const capability = mediaCapability(platform, kind);

    const result = await ctx.datax.call<DataXMedia>(capability, { id: postId, view: "full" }, {
      maxPrice: "0.05",
      cacheTtlMs: 0,
    });
    const media = result.data?.item;
    const files = media?.files ?? [];
    const candidates = files
      .filter((file) => file.url && file.watermark !== true && (!file.kind || file.kind === kind))
      .sort((a, b) => (b.bitrate ?? b.size ?? 0) - (a.bitrate ?? a.size ?? 0));
    const file = candidates[0] ?? files.find((item) => item.url);
    if (!file) throw new HttpError(404, "DataXAPI 没有返回可下载的文件地址");

    return ctx.media.download({
      url: file.url,
      platform,
      postId,
      kind,
      expiresAt: file.expires_at ?? null,
      metadata: {
        capability,
        quality: file.quality,
        codec: file.codec,
        width: file.width,
        height: file.height,
        bitrate: file.bitrate,
        sourceSize: file.size,
      },
    });
  });
}
