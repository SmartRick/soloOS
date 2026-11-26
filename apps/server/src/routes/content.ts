import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { platformSchema } from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError } from "../http.js";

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
      return {
        post,
        author: ctx.core.repositories.authors.get(platform, post.authorId),
        history: ctx.core.posts.history(platform, postId),
        media: ctx.core.archive.media({ platform, postId, limit: 50 }),
        libraryItem: ctx.core.library.findBySource(personaId, platform, postId),
      };
    },
  );
}
