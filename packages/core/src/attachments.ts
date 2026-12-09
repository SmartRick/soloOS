import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ChatAttachment, ChatAttachmentRepository } from "@maitian/db";

export class AttachmentQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentQuotaError";
  }
}

export interface AttachmentLimits {
  maxTotalBytes: number;
  maxConversationBytes: number;
  maxFileBytes: number;
}

const MIME_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

export class AttachmentService {
  constructor(
    private readonly repo: ChatAttachmentRepository,
    private readonly dataDir: string,
    private readonly limits: AttachmentLimits = {
      maxTotalBytes: 512 * 1024 * 1024,
      maxConversationBytes: 64 * 1024 * 1024,
      maxFileBytes: 8 * 1024 * 1024,
    },
  ) {}

  get(id: string, personaId?: string): ChatAttachment | null {
    const attachment = this.repo.get(id);
    if (!attachment) return null;
    if (personaId && attachment.personaId !== personaId) return null;
    return attachment;
  }

  urlOf(attachment: ChatAttachment): string {
    return `/api/personas/${encodeURIComponent(attachment.personaId)}/attachments/${attachment.id}/file`;
  }

  usage(personaId: string) {
    return this.repo.usage(personaId);
  }

  list(personaId: string, limit = 100): Array<ChatAttachment & { url: string }> {
    return this.repo
      .listByPersona(personaId, limit)
      .map((item) => ({ ...item, url: this.urlOf(item) }));
  }

  saveDataUrl(input: {
    personaId: string;
    conversationId: string;
    name?: string;
    dataUrl: string;
    bypassConversationQuota?: boolean;
  }): ChatAttachment & { url: string } {
    const match =
      /^data:(image\/(?:png|jpe?g|webp|gif));base64,([a-z0-9+/=\s]+)$/i.exec(
        input.dataUrl,
      );
    if (!match) throw new Error("只支持 PNG / JPEG / WebP / GIF 图片");
    const mime = match[1]!.toLowerCase().replace("image/jpg", "image/jpeg");
    const data = Buffer.from(match[2]!.replace(/\s/g, ""), "base64");
    if (data.length > this.limits.maxFileBytes)
      throw new AttachmentQuotaError(
        `单张图片不能超过 ${(this.limits.maxFileBytes / 1024 / 1024).toFixed(0)}MB`,
      );
    if (!input.bypassConversationQuota) {
      const conversation = this.repo.conversationUsage(input.conversationId);
      if (
        conversation.bytes + data.length >
        this.limits.maxConversationBytes
      )
        throw new AttachmentQuotaError(
          `当前会话附件已达到 ${(this.limits.maxConversationBytes / 1024 / 1024).toFixed(0)}MB 上限`,
        );
    }
    const total = this.repo.usage(input.personaId);
    if (total.bytes + data.length > this.limits.maxTotalBytes)
      throw new AttachmentQuotaError(
        `当前画像附件已达到 ${(this.limits.maxTotalBytes / 1024 / 1024).toFixed(0)}MB 上限`,
      );

    const sha256 = createHash("sha256").update(data).digest("hex");
    const existing = this.repo.findByHash(
      input.conversationId,
      sha256,
      input.personaId,
    );
    if (existing && fs.existsSync(existing.path))
      return { ...existing, url: this.urlOf(existing) };

    const id = this.repo.newId();
    const dir = path.join(
      this.dataDir,
      "attachments",
      input.personaId,
      input.conversationId,
    );
    fs.mkdirSync(dir, { recursive: true });
    const absolute = path.join(dir, `${id}${MIME_EXT[mime] ?? ".bin"}`);
    fs.writeFileSync(absolute, data);
    const attachment = this.repo.create({
      id,
      personaId: input.personaId,
      conversationId: input.conversationId,
      name: (input.name || "图片附件").slice(0, 200),
      mime,
      bytes: data.length,
      sha256,
      path: absolute,
    });
    return { ...attachment, url: this.urlOf(attachment) };
  }

  async resolveImage(
    value: string,
    personaId?: string,
  ): Promise<{ type: "image"; data: string; mimeType: string } | null> {
    if (value.startsWith("data:image/")) {
      const match = /^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/i.exec(
        value,
      );
      if (!match) return null;
      return {
        type: "image",
        mimeType: match[1]!.toLowerCase().replace("image/jpg", "image/jpeg"),
        data: match[2]!.replace(/\s/g, ""),
      };
    }
    const match = /\/attachments\/([^/?#]+)\/file/.exec(value);
    if (!match) return null;
    const attachment = this.repo.get(match[1]!);
    if (!attachment) return null;
    if (personaId && attachment.personaId !== personaId) return null;
    if (!fs.existsSync(attachment.path)) return null;
    return {
      type: "image",
      mimeType: attachment.mime || "image/jpeg",
      data: fs.readFileSync(attachment.path).toString("base64"),
    };
  }

  absolutePath(attachment: ChatAttachment): string {
    return attachment.path;
  }

  private unlinkSafe(filePath: string): void {
    const root = path.resolve(this.dataDir, "attachments");
    const target = path.resolve(filePath);
    if (target !== root && !target.startsWith(root + path.sep)) return;
    try {
      fs.unlinkSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    }
  }

  remove(
    personaId: string,
    attachmentId: string,
  ): { deleted: boolean; bytes: number } {
    const attachment = this.repo.get(attachmentId);
    if (!attachment || attachment.personaId !== personaId) {
      return { deleted: false, bytes: 0 };
    }
    this.unlinkSafe(attachment.path);
    this.repo.remove(attachment.id);
    return { deleted: true, bytes: attachment.bytes };
  }

  cleanupOrphans(personaId: string): { removed: number; freedBytes: number } {
    const orphans = this.repo.findOrphans(personaId);
    let removed = 0;
    let freedBytes = 0;
    for (const attachment of orphans) {
      this.unlinkSafe(attachment.path);
      this.repo.remove(attachment.id);
      removed += 1;
      freedBytes += attachment.bytes;
    }
    return { removed, freedBytes };
  }
}
