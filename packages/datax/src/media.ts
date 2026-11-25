import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DataXArchiveRepository, MediaAssetRow } from "@maitian/db";
import { safeFilename, sha256 } from "./utils.js";

export interface MediaDownloadInput {
  url: string;
  platform: string;
  postId: string;
  kind?: string;
  expiresAt?: string | null;
  metadata?: Record<string, unknown>;
  maxBytes?: number;
  signal?: AbortSignal;
}

const MIME_EXTENSION: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
};

export class MediaArchive {
  constructor(
    private readonly dataDir: string,
    private readonly repo: DataXArchiveRepository,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async download(input: MediaDownloadInput): Promise<MediaAssetRow> {
    const urlHash = sha256(input.url);
    const existing = this.repo.getMediaByHash(input.platform, input.postId, urlHash);
    if (existing && fs.existsSync(existing.path) && fs.statSync(existing.path).size > 0) {
      return existing;
    }

    const maxBytes = input.maxBytes ?? 500 * 1024 * 1024;
    const response = await this.fetchImpl(input.url, {
      signal: input.signal,
      headers: { "user-agent": "Mozilla/5.0 (compatible; MaitianArchive/1.0)" },
    });
    if (!response.ok || !response.body) {
      throw new Error(`media download failed: HTTP ${response.status}`);
    }

    const mime = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > maxBytes) throw new Error(`media too large: ${declared} bytes`);

    let fileName = safeFilename(input.url);
    if (!path.extname(fileName) && MIME_EXTENSION[mime]) fileName += MIME_EXTENSION[mime];
    const dir = path.join(this.dataDir, "archive", "media", input.platform, input.postId);
    await fsp.mkdir(dir, { recursive: true });
    const absolute = path.join(dir, `${urlHash.slice(0, 12)}-${fileName}`);
    const part = `${absolute}.part`;

    const contentHash = createHash("sha256");
    let bytes = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          callback(new Error(`media too large: >${maxBytes} bytes`));
          return;
        }
        contentHash.update(chunk);
        callback(null, chunk);
      },
    });

    try {
      await pipeline(Readable.fromWeb(response.body as never), meter, fs.createWriteStream(part));
      await fsp.rename(part, absolute);
    } catch (error) {
      await fsp.rm(part, { force: true });
      throw error;
    }

    return this.repo.recordMedia({
      platform: input.platform,
      postId: input.postId,
      kind: input.kind ?? "video",
      sourceUrl: input.url,
      urlHash,
      path: absolute,
      mime,
      bytes,
      sha256: contentHash.digest("hex"),
      expiresAt: input.expiresAt ?? null,
      metadata: input.metadata ?? {},
    });
  }
}
