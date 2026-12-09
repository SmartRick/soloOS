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

  findByHash(
    conversationId: string,
    sha256: string,
    personaId?: string,
  ): ChatAttachment | null {
    const row = (
      personaId
        ? this.db
            .prepare(
              "SELECT * FROM chat_attachments WHERE persona_id=? AND conversation_id=? AND sha256=? LIMIT 1",
            )
            .get(personaId, conversationId, sha256)
        : this.db
            .prepare(
              "SELECT * FROM chat_attachments WHERE conversation_id=? AND sha256=? LIMIT 1",
            )
            .get(conversationId, sha256)
    ) as Row | undefined;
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

  findOrphans(personaId: string): ChatAttachment[] {
    const attachments = (
      this.db
        .prepare(
          "SELECT * FROM chat_attachments WHERE persona_id=? ORDER BY created_at DESC",
        )
        .all(personaId) as Row[]
    ).map(map);
    if (!attachments.length) return [];
    const activeRows = this.db
      .prepare(
        "SELECT id, messages_json FROM conversations WHERE persona_id=? AND deleted_at IS NULL",
      )
      .all(personaId) as Row[];
    const messagesByConv = new Map<string, string>();
    for (const row of activeRows) {
      messagesByConv.set(asString(row.id), asString(row.messages_json));
    }
    const libraryTexts: string[] = [];
    const itemRows = this.db
      .prepare(
        "SELECT body, notes, cover_url FROM library_items WHERE persona_id=?",
      )
      .all(personaId) as Row[];
    for (const row of itemRows) {
      libraryTexts.push(
        asString(row.body),
        asString(row.notes),
        asString(row.cover_url),
      );
    }
    const versionRows = this.db
      .prepare(
        `SELECT v.body, v.notes FROM library_item_versions v
         JOIN library_items i ON i.id = v.item_id
         WHERE i.persona_id=?`,
      )
      .all(personaId) as Row[];
    for (const row of versionRows) {
      libraryTexts.push(asString(row.body), asString(row.notes));
    }
    const proposalRows = this.db
      .prepare(
        "SELECT patch_json FROM library_proposals WHERE persona_id=? AND status='pending'",
      )
      .all(personaId) as Row[];
    for (const row of proposalRows) {
      libraryTexts.push(asString(row.patch_json));
    }
    return attachments.filter((att) => {
      if (libraryTexts.some((text) => text.includes(att.id))) return false;
      if (att.conversationId === "library") return true;
      const messages = messagesByConv.get(att.conversationId);
      if (messages === undefined) return true;
      return !messages.includes(att.id);
    });
  }

  remove(id: string): void {
    this.db.prepare("DELETE FROM chat_attachments WHERE id=?").run(id);
  }

  newId(): string {
    return `att_${randomUUID()}`;
  }
}
