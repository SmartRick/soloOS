import type { Persona, PersonaInput, PersonaKeyword, PersonaUpdate } from "@maitian/shared";
import { asString, nowIso, parseJson, slackId, type DB, type Row } from "./helpers.js";

interface PersonaRow extends Row {
  id: string;
  name: string;
  vertical: string;
  positioning: string;
  audience: string;
  goal: string;
  motivation: string;
  tone: string;
  taboos: string;
  formats: string;
  target_followers_min: number | null;
  target_followers_max: number | null;
  cadence: string;
  status: "active" | "archived";
  created_at: string;
  updated_at: string;
}

function mapKeyword(row: Row): PersonaKeyword {
  return {
    keyword: asString(row.keyword),
    kind: asString(row.kind, "include") as PersonaKeyword["kind"],
    weight: Number(row.weight ?? 1),
  };
}

function mapPersona(row: PersonaRow, keywords: PersonaKeyword[]): Persona {
  return {
    id: row.id,
    name: row.name,
    vertical: row.vertical,
    positioning: row.positioning,
    audience: row.audience,
    goal: row.goal,
    motivation: row.motivation,
    tone: row.tone,
    taboos: parseJson<string[]>(row.taboos, []),
    formats: parseJson<string[]>(row.formats, []),
    targetFollowersMin: row.target_followers_min ?? undefined,
    targetFollowersMax: row.target_followers_max ?? undefined,
    cadence: row.cadence,
    keywords,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return slug.length > 0 ? slug : "persona";
}

export class PersonaRepository {
  constructor(private readonly db: DB) {}

  private keywordsOf(personaId: string): PersonaKeyword[] {
    return this.db
      .prepare("SELECT keyword, kind, weight FROM persona_keywords WHERE persona_id = ? ORDER BY rowid")
      .all(personaId)
      .map((row) => mapKeyword(row as Row));
  }

  list(includeArchived = false): Persona[] {
    const sql = includeArchived
      ? "SELECT * FROM personas ORDER BY created_at"
      : "SELECT * FROM personas WHERE status = 'active' ORDER BY created_at";
    return (this.db.prepare(sql).all() as unknown as PersonaRow[]).map((row) =>
      mapPersona(row, this.keywordsOf(row.id)),
    );
  }

  get(id: string): Persona | null {
    const row = this.db.prepare("SELECT * FROM personas WHERE id = ?").get(id) as unknown as PersonaRow | undefined;
    return row ? mapPersona(row, this.keywordsOf(row.id)) : null;
  }

  create(input: PersonaInput): Persona {
    const id = `${slugify(input.name)}_${Math.random().toString(36).slice(2, 6)}`;
    const now = nowIso();
    this.db.prepare(
      `INSERT INTO personas (
        id, name, vertical, positioning, audience, goal, motivation, tone,
        taboos, formats, target_followers_min, target_followers_max, cadence,
        status, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      input.name,
      input.vertical,
      input.positioning,
      input.audience,
      input.goal,
      input.motivation,
      input.tone,
      JSON.stringify(input.taboos),
      JSON.stringify(input.formats),
      input.targetFollowersMin ?? null,
      input.targetFollowersMax ?? null,
      input.cadence,
      "active",
      now,
      now,
    );
    this.replaceKeywords(id, input.keywords);
    return this.get(id) as Persona;
  }

  update(id: string, patch: PersonaUpdate): Persona {
    const existing = this.get(id);
    if (!existing) throw new Error(`persona not found: ${id}`);
    const next: Persona = {
      ...existing,
      ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
      id,
      keywords: patch.keywords ?? existing.keywords,
      updatedAt: nowIso(),
    };
    this.db.prepare(
      `UPDATE personas SET
        name=?, vertical=?, positioning=?, audience=?, goal=?, motivation=?, tone=?,
        taboos=?, formats=?, target_followers_min=?, target_followers_max=?, cadence=?,
        status=?, updated_at=?
      WHERE id=?`,
    ).run(
      next.name,
      next.vertical,
      next.positioning,
      next.audience,
      next.goal,
      next.motivation,
      next.tone,
      JSON.stringify(next.taboos),
      JSON.stringify(next.formats),
      next.targetFollowersMin ?? null,
      next.targetFollowersMax ?? null,
      next.cadence,
      next.status,
      next.updatedAt,
      id,
    );
    if (patch.keywords) this.replaceKeywords(id, patch.keywords);
    return this.get(id) as Persona;
  }

  archive(id: string): void {
    this.db.prepare("UPDATE personas SET status='archived', updated_at=? WHERE id=?").run(nowIso(), id);
  }

  restore(id: string): Persona | null {
    const existing = this.get(id);
    if (!existing) return null;
    this.db.prepare("UPDATE personas SET status='active', updated_at=? WHERE id=?").run(nowIso(), id);
    return this.get(id);
  }

  private replaceKeywords(personaId: string, keywords: PersonaKeyword[]): void {
    this.db.prepare("DELETE FROM persona_keywords WHERE persona_id = ?").run(personaId);
    const insert = this.db.prepare(
      "INSERT INTO persona_keywords (persona_id, keyword, kind, weight) VALUES (?,?,?,?)",
    );
    for (const keyword of keywords) {
      insert.run(personaId, keyword.keyword, keyword.kind, keyword.weight);
    }
  }
}

