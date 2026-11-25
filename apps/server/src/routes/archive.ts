import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { HttpError } from "../http.js";

const callParams = z.object({ id: z.coerce.number().int().positive() });
const mediaParams = z.object({ id: z.coerce.number().int().positive() });

function insideDataDir(dataDir: string, file: string): string {
  const root = path.resolve(dataDir);
  const absolute = path.resolve(root, file);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    throw new HttpError(400, "invalid archive path");
  }
  return absolute;
}

export function registerArchiveRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get("/api/archive/calls", async (request) => {
    const query = request.query as { capability?: string; q?: string; limit?: string; offset?: string };
    return {
      items: ctx.core.archive.calls({
        capability: query.capability,
        query: query.q,
        limit: Math.min(Math.max(Number(query.limit ?? 50), 1), 200),
        offset: Math.max(Number(query.offset ?? 0), 0),
      }),
    };
  });

  app.get("/api/archive/calls/:id", async (request) => {
    const parsed = callParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid call id");
    const call = ctx.core.archive.call(parsed.data.id);
    if (!call) throw new HttpError(404, "call not found");
    return call;
  });

  app.get("/api/archive/calls/:id/raw", async (request, reply) => {
    const parsed = callParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid call id");
    const call = ctx.core.archive.call(parsed.data.id);
    if (!call) throw new HttpError(404, "call not found");
    if (!call.responsePath) throw new HttpError(404, "raw response not archived");
    const file = insideDataDir(ctx.config.dataDir, call.responsePath);
    const text = await fsp.readFile(file, "utf8");
    return reply.type("application/json; charset=utf-8").send(text);
  });

  app.get("/api/archive/media/:id/file", async (request, reply) => {
    const parsed = mediaParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid media id");
    const media = ctx.core.archive.getMedia(parsed.data.id);
    if (!media) throw new HttpError(404, "media not found");
    const file = insideDataDir(ctx.config.dataDir, media.path);
    if (!fs.existsSync(file)) throw new HttpError(404, "media file missing");
    return reply
      .type(media.mime || "application/octet-stream")
      .header("content-length", String(fs.statSync(file).size))
      .send(fs.createReadStream(file));
  });

  app.get("/api/archive/media", async (request) => {
    const query = request.query as { platform?: string; postId?: string; limit?: string };
    return {
      items: ctx.core.archive.media({
        platform: query.platform,
        postId: query.postId,
        limit: Math.min(Math.max(Number(query.limit ?? 100), 1), 500),
      }),
    };
  });

  app.get("/api/archive/spend", async (request) => {
    const query = request.query as { day?: string };
    return ctx.core.archive.spend(query.day);
  });
}
