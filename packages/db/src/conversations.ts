import { randomUUID } from "node:crypto";
import type { Conversation, ConversationMessage, ConversationSummary } from "@maitian/shared";
import { type DB, type Row, asString, parseJson, nowIso } from "./helpers.js";

function mapConversation(row: Row): Conversation {
  return { id: asString(row.id), personaId: asString(row.persona_id), title: asString(row.title), messages: parseJson<ConversationMessage[]>(row.messages_json, []), revision: Number(row.revision), createdAt: asString(row.created_at), updatedAt: asString(row.updated_at) };
}
export class ConversationRepository {
  constructor(private readonly db: DB) {}
  list(personaId: string): ConversationSummary[] {
    return (this.db.prepare("SELECT id,persona_id,title,revision,created_at,updated_at FROM conversations WHERE persona_id=? AND deleted_at IS NULL ORDER BY updated_at DESC,id DESC").all(personaId) as Row[]).map((row) => { const { messages, ...summary } = mapConversation(row); return summary; });
  }
  get(id: string): Conversation | null {
    const row = this.db.prepare("SELECT * FROM conversations WHERE id=? AND deleted_at IS NULL").get(id) as Row | undefined;
    return row ? mapConversation(row) : null;
  }
  create(personaId: string): Conversation {
    const id = randomUUID(), now = nowIso();
    this.db.prepare("INSERT INTO conversations(id,persona_id,title,created_at,updated_at) VALUES (?,?,'新对话',?,?)").run(id, personaId, now, now);
    return this.get(id)!;
  }
  save(id: string, messages: ConversationMessage[], revision: number, customTitle?: string): Conversation | null {
    const current = this.db.prepare("SELECT title, title_locked FROM conversations WHERE id=? AND deleted_at IS NULL").get(id) as { title?: string; title_locked?: number } | undefined;
    if (!current) return null;
    const cleanedCustom = typeof customTitle === "string" ? customTitle.trim().slice(0, 60) : "";
    const first = messages.find((message) => message.role === "user");
    const autoTitle = first?.content.trim().replace(/\s+/g, " ").slice(0, 36) || "新对话";
    const locked = cleanedCustom ? 1 : Number(current.title_locked ?? 0);
    const title = cleanedCustom || (locked ? asString(current.title, autoTitle) : autoTitle);
    const result = this.db.prepare("UPDATE conversations SET messages_json=?,title=?,title_locked=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND deleted_at IS NULL")
      .run(JSON.stringify(messages), title, locked, nowIso(), id, revision);
    return result.changes ? this.get(id) : null;
  }
  rename(id: string, title: string): Conversation | null {
    const cleaned = title.trim().slice(0, 60);
    if (!cleaned) return null;
    const result = this.db.prepare("UPDATE conversations SET title=?,title_locked=1,revision=revision+1,updated_at=? WHERE id=? AND deleted_at IS NULL")
      .run(cleaned, nowIso(), id);
    return result.changes ? this.get(id) : null;
  }
  remove(id: string): void { this.db.prepare("UPDATE conversations SET deleted_at=? WHERE id=?").run(nowIso(), id); }
}
