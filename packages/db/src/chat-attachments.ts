import { randomUUID } from "node:crypto";
import { asString, nowIso, type DB, type Row } from "./helpers.js";

export interface ChatAttachment {
  id: string;
  personaId: string;
  conversationId: string;
  name: string;
  mime: string;
  bytes: number;
  sha256: string;
  path: string;
  createdAt: string;
}

function map(row: Row): ChatAttachment {
  return {
    id: asString(row.id),
    personaId: asString(row.persona_id),
    conversationId: asString(row.conversation_id),
    name: asString(row.name),
    mime: asString(row.mime),
    bytes: Number(row.bytes ?? 0),
    sha256: asString(row.sha256),
    path: asString(row.path),
    createdAt: asString(row.created_at),
  };
}

export class ChatAttachmentRepository {
  constructor(private readonly db: DB) {}

  create(input: Omit<ChatAttachment, "createdAt">): ChatAttachment {
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO chat_attachments
          (id, persona_id, conversation_id, name, mime, bytes, sha256, path, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        input.id,
        input.personaId,
        input.conversationId,
        input.name,
        input.mime,
        input.bytes,
        input.sha256,
        input.path,
        now,
      );
    return this.get(input.id) as ChatAttachment;
  }

  get(id: string): ChatAttachment | null {
    const row = this.db
      .prepare("SELECT * FROM chat_attachments WHERE id=?")
      .get(id) as Row | undefined;
    return row ? map(row) : null;
  }

  findByHash(conversationId: string, sha256: string): ChatAttachment | null {
    const row = this.db
      .prepare(
        "SELECT * FROM chat_attachments WHERE conversation_id=? AND sha256=? LIMIT 1",
      )
      .get(conversationId, sha256) as Row | undefined;
    return row ? map(row) : null;
  }

  usage(personaId: string) {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count, COALESCE(SUM(bytes),0) AS bytes FROM chat_attachments WHERE persona_id=?",
      )
      .get(personaId) as { count?: number; bytes?: number } | undefined;
    return { count: Number(row?.count ?? 0), bytes: Number(row?.bytes ?? 0) };
  }

  conversationUsage(conversationId: string) {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count, COALESCE(SUM(bytes),0) AS bytes FROM chat_attachments WHERE conversation_id=?",
      )
      .get(conversationId) as { count?: number; bytes?: number } | undefined;
    return { count: Number(row?.count ?? 0), bytes: Number(row?.bytes ?? 0) };
  }

  listByPersona(personaId: string, limit = 100): ChatAttachment[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM chat_attachments WHERE persona_id=? ORDER BY created_at DESC LIMIT ?",
        )
        .all(personaId, Math.min(Math.max(limit, 1), 500)) as Row[]
    ).map(map);
  }

  remove(id: string): void {
    this.db.prepare("DELETE FROM chat_attachments WHERE id=?").run(id);
  }

  newId(): string {
    return `att_${randomUUID()}`;
  }
}
