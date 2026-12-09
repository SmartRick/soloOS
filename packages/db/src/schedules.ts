import type { Platform } from "@maitian/shared";
import { asBoolean, asString, nowIso, parseJson, type DB, type Row } from "./helpers.js";

export interface PersonaSchedule {
  personaId: string;
  enabled: boolean;
  intelTime: string;
  reviewTime: string;
  timezone: string;
  platforms: Platform[];
  lastIntelDay: string | null;
  lastReviewDay: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewSnapshot {
  id: number;
  personaId: string;
  day: string;
  kind: string;
  summary: string;
  metrics: Record<string, unknown>;
  createdAt: string;
}

function mapSchedule(row: Row): PersonaSchedule {
  return {
    personaId: asString(row.persona_id),
    enabled: asBoolean(row.enabled),
    intelTime: asString(row.intel_time, "08:30"),
    reviewTime: asString(row.review_time, "21:00"),
    timezone: asString(row.timezone, "Asia/Shanghai"),
    platforms: parseJson<Platform[]>(row.platforms, [
      "douyin",
      "xiaohongshu",
    ]),
    lastIntelDay:
      row.last_intel_day == null ? null : asString(row.last_intel_day),
    lastReviewDay:
      row.last_review_day == null ? null : asString(row.last_review_day),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

function mapReview(row: Row): ReviewSnapshot {
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    day: asString(row.day),
    kind: asString(row.kind, "daily"),
    summary: asString(row.summary),
    metrics: parseJson<Record<string, unknown>>(row.metrics_json, {}),
    createdAt: asString(row.created_at),
  };
}

export class ScheduleRepository {
  constructor(private readonly db: DB) {}

  get(personaId: string): PersonaSchedule | null {
    const row = this.db
      .prepare("SELECT * FROM persona_schedules WHERE persona_id=?")
      .get(personaId) as Row | undefined;
    return row ? mapSchedule(row) : null;
  }

  ensure(personaId: string): PersonaSchedule {
    const existing = this.get(personaId);
    if (existing) return existing;
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO persona_schedules
          (persona_id, enabled, intel_time, review_time, timezone, platforms, created_at, updated_at)
         VALUES (?,0,'08:30','21:00','Asia/Shanghai','["douyin","xiaohongshu"]',?,?)`,
      )
      .run(personaId, now, now);
    return this.get(personaId) as PersonaSchedule;
  }

  update(
    personaId: string,
    patch: {
      enabled?: boolean;
      intelTime?: string;
      reviewTime?: string;
      timezone?: string;
      platforms?: Platform[];
    },
  ): PersonaSchedule {
    this.ensure(personaId);
    this.db
      .prepare(
        `UPDATE persona_schedules SET
          enabled=COALESCE(?,enabled), intel_time=COALESCE(?,intel_time),
          review_time=COALESCE(?,review_time), timezone=COALESCE(?,timezone),
          platforms=COALESCE(?,platforms), updated_at=?
         WHERE persona_id=?`,
      )
      .run(
        patch.enabled === undefined ? null : Number(patch.enabled),
        patch.intelTime ?? null,
        patch.reviewTime ?? null,
        patch.timezone ?? null,
        patch.platforms ? JSON.stringify(patch.platforms) : null,
        nowIso(),
        personaId,
      );
    return this.get(personaId) as PersonaSchedule;
  }

  listEnabled(): PersonaSchedule[] {
    return (
      this.db
        .prepare(
          `SELECT s.* FROM persona_schedules s
             JOIN personas p ON p.id = s.persona_id
            WHERE s.enabled = 1 AND p.status = 'active'`,
        )
        .all() as Row[]
    ).map(mapSchedule);
  }

  markIntel(personaId: string, day: string): void {
    this.db
      .prepare(
        "UPDATE persona_schedules SET last_intel_day=?, updated_at=? WHERE persona_id=?",
      )
      .run(day, nowIso(), personaId);
  }

  markReview(personaId: string, day: string): void {
    this.db
      .prepare(
        "UPDATE persona_schedules SET last_review_day=?, updated_at=? WHERE persona_id=?",
      )
      .run(day, nowIso(), personaId);
  }
}

export class ReviewRepository {
  constructor(private readonly db: DB) {}

  save(input: {
    personaId: string;
    day: string;
    kind?: string;
    summary: string;
    metrics: Record<string, unknown>;
  }): ReviewSnapshot {
    this.db
      .prepare(
        `INSERT INTO review_snapshots
          (persona_id, day, kind, summary, metrics_json, created_at)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT(persona_id, day, kind) DO UPDATE SET
           summary=excluded.summary, metrics_json=excluded.metrics_json,
           created_at=excluded.created_at`,
      )
      .run(
        input.personaId,
        input.day,
        input.kind ?? "daily",
        input.summary,
        JSON.stringify(input.metrics),
        nowIso(),
      );
    const row = this.db
      .prepare(
        "SELECT * FROM review_snapshots WHERE persona_id=? AND day=? AND kind=?",
      )
      .get(input.personaId, input.day, input.kind ?? "daily") as Row;
    return mapReview(row);
  }

  list(personaId: string, limit = 30): ReviewSnapshot[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM review_snapshots WHERE persona_id=? ORDER BY day DESC LIMIT ?",
        )
        .all(personaId, Math.min(Math.max(limit, 1), 200)) as Row[]
    ).map(mapReview);
  }

  get(personaId: string, day: string, kind = "daily"): ReviewSnapshot | null {
    const row = this.db
      .prepare(
        "SELECT * FROM review_snapshots WHERE persona_id=? AND day=? AND kind=?",
      )
      .get(personaId, day, kind) as Row | undefined;
    return row ? mapReview(row) : null;
  }
}
