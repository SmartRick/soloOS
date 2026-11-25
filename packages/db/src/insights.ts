import { asNumber, asString, nowIso, parseJson, type DB, type Row } from "./helpers.js";

export interface Insight {
  id: number;
  personaId: string;
  kind: string;
  statement: string;
  evidence: Record<string, unknown>;
  confidence: number | null;
  source: string;
  createdAt: string;
  lastSeenAt: string | null;
}

function mapInsight(row: Row): Insight {
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    kind: asString(row.kind, "note"),
    statement: asString(row.statement),
    evidence: parseJson<Record<string, unknown>>(row.evidence_json, {}),
    confidence: asNumber(row.confidence),
    source: asString(row.source, "manual"),
    createdAt: asString(row.created_at),
    lastSeenAt: row.last_seen_at == null ? null : asString(row.last_seen_at),
  };
}

export class InsightRepository {
  constructor(private readonly db: DB) {}

  create(input: {
    personaId: string;
    kind?: string;
    statement: string;
    evidence?: Record<string, unknown>;
    confidence?: number;
    source?: string;
  }): Insight {
    const result = this.db
      .prepare(
        `INSERT INTO insights (persona_id, kind, statement, evidence_json, confidence, source, created_at, last_seen_at)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        input.personaId,
        input.kind ?? "note",
        input.statement,
        JSON.stringify(input.evidence ?? {}),
        input.confidence ?? null,
        input.source ?? "manual",
        nowIso(),
        nowIso(),
      );
    return mapInsight(this.db.prepare("SELECT * FROM insights WHERE id=?").get(Number(result.lastInsertRowid)) as Row);
  }

  list(personaId: string, limit = 50): Insight[] {
    return (
      this.db
        .prepare("SELECT * FROM insights WHERE persona_id=? ORDER BY created_at DESC LIMIT ?")
        .all(personaId, limit) as Row[]
    ).map(mapInsight);
  }

  search(personaId: string, query: string, limit = 10): Insight[] {
    const cleaned = query.replace(/["']/g, " ").trim();
    if (!cleaned) return this.list(personaId, limit);
    try {
      const match = cleaned.split(/\s+/).map((part) => `"${part}"`).join(" OR ");
      return (
        this.db
          .prepare(
            `SELECT i.* FROM insights i
             JOIN insights_fts f ON f.rowid = i.id
             WHERE i.persona_id = ? AND insights_fts MATCH ?
             ORDER BY i.created_at DESC LIMIT ?`,
          )
          .all(personaId, match, limit) as Row[]
      ).map(mapInsight);
    } catch {
      return (
        this.db
          .prepare(
            "SELECT * FROM insights WHERE persona_id=? AND statement LIKE ? ORDER BY created_at DESC LIMIT ?",
          )
          .all(personaId, `%${cleaned}%`, limit) as Row[]
      ).map(mapInsight);
    }
  }
}
