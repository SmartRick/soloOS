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

function safeInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

function parseByteRange(
  header: string,
  total: number,
): { start: number; end: number } | "invalid" {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return "invalid";
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return "invalid";
  if (total <= 0) return "invalid";
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    const start = Math.max(total - suffix, 0);
    return { start, end: total - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd ? Math.min(Number(rawEnd), total - 1) : total - 1;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= total ||
    end < start
  ) {
    return "invalid";
  }
  return { start, end };
}

export function registerArchiveRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get("/api/archive/calls", async (request) => {
    const query = request.query as { capability?: string; status?: string; q?: string; limit?: string; offset?: string };
    return {
      items: ctx.core.archive.calls({
        capability: query.capability,
        status: query.status,
        query: query.q,
        limit: safeInt(query.limit, 50, 1, 200),
        offset: safeInt(query.offset, 0, 0, 1_000_000),
      }),
    };
  });

  app.delete("/api/archive/calls/:id", async (request) => {
    const parsed = callParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid call id");
    const removed = ctx.core.archive.deleteCall(parsed.data.id);
    if (!removed) throw new HttpError(404, "call not found");
    if (removed.responsePath) {
      try {
        await fsp.unlink(insideDataDir(ctx.config.dataDir, removed.responsePath));
      } catch {
        // Ignore missing archive file
      }
    }
    return { deleted: true, id: removed.id };
  });

  app.post("/api/archive/cleanup", async (request) => {
    const body = z
      .object({ olderThanDays: z.number().int().min(1).max(3650).default(30) })
      .parse(request.body ?? {});
    const cutoff = new Date(
      Date.now() - body.olderThanDays * 24 * 3600 * 1000,
    ).toISOString();
    const removed = ctx.core.archive.purgeCallsBefore(cutoff);
    let filesRemoved = 0;
    for (const row of removed) {
      if (!row.responsePath) continue;
      try {
        await fsp.unlink(insideDataDir(ctx.config.dataDir, row.responsePath));
        filesRemoved += 1;
      } catch {
        // Ignore missing archive file
      }
    }
    return { removed: removed.length, filesRemoved, cutoff };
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
    try {
      const text = await fsp.readFile(file, "utf8");
      return reply.type("application/json; charset=utf-8").send(text);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw new HttpError(404, "raw response file missing");
      }
      throw error;
    }
  });

  app.get("/api/archive/media/:id/file", async (request, reply) => {
    const parsed = mediaParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid media id");
    const media = ctx.core.archive.getMedia(parsed.data.id);
    if (!media) throw new HttpError(404, "media not found");
    const file = insideDataDir(ctx.config.dataDir, media.path);
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw new HttpError(404, "media file missing");
      }
      throw error;
    }
    if (!stat.isFile()) throw new HttpError(404, "media file missing");
    const total = stat.size;
    const mime = media.mime || "application/octet-stream";
    const rangeHeader = request.headers.range;
    if (typeof rangeHeader === "string" && rangeHeader.trim()) {
      const range = parseByteRange(rangeHeader, total);
      if (range === "invalid") {
        return reply
          .status(416)
          .header("accept-ranges", "bytes")
          .header("content-range", `bytes */${total}`)
          .send();
      }
      const chunkSize = range.end - range.start + 1;
      return reply
        .status(206)
        .type(mime)
        .header("accept-ranges", "bytes")
        .header("content-range", `bytes ${range.start}-${range.end}/${total}`)
        .header("content-length", String(chunkSize))
        .send(fs.createReadStream(file, { start: range.start, end: range.end }));
    }
    return reply
      .type(mime)
      .header("accept-ranges", "bytes")
      .header("content-length", String(total))
      .send(fs.createReadStream(file));
  });

  app.get("/api/archive/media", async (request) => {
    const query = request.query as { platform?: string; postId?: string; limit?: string; offset?: string };
    return {
      items: ctx.core.archive.media({
        platform: query.platform,
        postId: query.postId,
        limit: safeInt(query.limit, 60, 1, 500),
        offset: safeInt(query.offset, 0, 0, 1_000_000),
      }),
    };
  });

  app.delete("/api/archive/media/:id", async (request) => {
    const parsed = mediaParams.safeParse(request.params);
    if (!parsed.success) throw new HttpError(400, "invalid media id");
    const removed = ctx.core.archive.deleteMedia(parsed.data.id);
    if (!removed) throw new HttpError(404, "media not found");
    if (removed.path) {
      try {
        await fsp.unlink(insideDataDir(ctx.config.dataDir, removed.path));
      } catch {
        // Ignore missing media file
      }
    }
    return { deleted: true, id: removed.id, bytes: removed.bytes };
  });

  app.get("/api/archive/spend", async (request) => {
    const query = request.query as { day?: string };
    return ctx.core.archive.spend(query.day);
  });
}
