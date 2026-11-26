import type { LibraryItem, LibraryItemInput, Platform } from "@maitian/shared";
import {
  asNumber,
  asString,
  nowIso,
  parseJson,
  type DB,
  type Row,
} from "./helpers.js";

function mapItem(row: Row): LibraryItem {
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    kind: asString(row.kind, "inspiration") as LibraryItem["kind"],
    status: asString(row.status, "saved") as LibraryItem["status"],
    title: asString(row.title),
    angle: asString(row.angle),
    notes: asString(row.notes),
    tags: parseJson<string[]>(row.tags, []),
    platform:
      row.platform == null
        ? null
        : (asString(row.platform) as LibraryItem["platform"]),
    postId: row.post_id == null ? null : asString(row.post_id),
    episodeId: row.episode_id == null ? null : asString(row.episode_id),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

export class LibraryRepository {
  constructor(private readonly db: DB) {}

  create(input: LibraryItemInput): LibraryItem {
    if (input.platform && input.postId) {
      const existing = this.findBySource(
        input.personaId,
        input.platform,
        input.postId,
      );
      if (existing) {
        if (
          input.kind === "topic" &&
          existing.kind === "inspiration" &&
          ["inbox", "saved"].includes(existing.status)
        )
          return this.update(existing.id, { status: "selected" })!;
        return existing;
      }
    }
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO library_items
          (persona_id, kind, status, title, angle, notes, tags, platform, post_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(persona_id, platform, post_id) WHERE post_id IS NOT NULL DO UPDATE SET
           kind=excluded.kind, status=excluded.status, title=excluded.title, angle=excluded.angle,
           notes=excluded.notes, tags=excluded.tags, updated_at=excluded.updated_at`,
      )
      .run(
        input.personaId,
        input.kind,
        input.status,
        input.title,
        input.angle,
        input.notes,
        JSON.stringify(input.tags),
        input.platform ?? null,
        input.postId ?? null,
        now,
        now,
      );
    const row = this.db
      .prepare(
        `SELECT * FROM library_items WHERE persona_id=? AND COALESCE(platform,'')=COALESCE(?,'')
         AND COALESCE(post_id,'')=COALESCE(?,'') ORDER BY id DESC LIMIT 1`,
      )
      .get(input.personaId, input.platform ?? null, input.postId ?? null) as
      | Row
      | undefined;
    if (!row) throw new Error("library item insert failed");
    return mapItem(row);
  }

  list(personaId: string, status?: string, kind?: string): LibraryItem[] {
    const params: string[] = [personaId];
    const where = ["persona_id = ?"];
    if (status) {
      where.push("status = ?");
      params.push(status);
    }
    if (kind) {
      where.push("kind = ?");
      params.push(kind);
    }
    return (
      this.db
        .prepare(
          `SELECT * FROM library_items WHERE ${where.join(" AND ")} ORDER BY updated_at DESC`,
        )
        .all(...params) as Row[]
    ).map(mapItem);
  }

  update(
    id: number,
    patch: {
      status?: string;
      title?: string;
      angle?: string;
      notes?: string;
      tags?: string[];
      episodeId?: string;
      platform?: Platform | null;
    },
  ): LibraryItem | null {
    const row = this.db
      .prepare("SELECT * FROM library_items WHERE id=?")
      .get(id) as Row | undefined;
    if (!row) return null;
    this.db
      .prepare(
        `UPDATE library_items SET kind=CASE WHEN ? IN ('selected','scripting','used') THEN 'topic' ELSE kind END, status=COALESCE(?,status), title=COALESCE(?,title), angle=COALESCE(?,angle),
         notes=COALESCE(?,notes), tags=COALESCE(?,tags), episode_id=COALESCE(?,episode_id), platform=CASE WHEN ? THEN ? ELSE platform END, updated_at=? WHERE id=?`,
      )
      .run(
        patch.status ?? null,
        patch.status ?? null,
        patch.title ?? null,
        patch.angle ?? null,
        patch.notes ?? null,
        patch.tags ? JSON.stringify(patch.tags) : null,
        patch.episodeId ?? null,
        patch.platform !== undefined && row.post_id == null ? 1 : 0,
        patch.platform ?? null,
        nowIso(),
        id,
      );
    return mapItem(
      this.db.prepare("SELECT * FROM library_items WHERE id=?").get(id) as Row,
    );
  }

  get(id: number): LibraryItem | null {
    const row = this.db
      .prepare("SELECT * FROM library_items WHERE id=?")
      .get(id) as Row | undefined;
    return row ? mapItem(row) : null;
  }

  findBySource(
    personaId: string,
    platform: string,
    postId: string,
  ): LibraryItem | null {
    const row = this.db
      .prepare(
        "SELECT * FROM library_items WHERE persona_id=? AND platform=? AND post_id=?",
      )
      .get(personaId, platform, postId) as Row | undefined;
    return row ? mapItem(row) : null;
  }
}
