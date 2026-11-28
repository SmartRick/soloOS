import { randomUUID } from "node:crypto";
import {
  asBoolean,
  asNumber,
  asString,
  nowIso,
  parseJson,
  type DB,
  type Row,
} from "./helpers.js";

export type JobStatus =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | "cancelled";

export interface Job {
  id: string;
  type: string;
  personaId: string | null;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  lastError: string;
  result: unknown;
  runAfter: string | null;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

function mapJob(row: Row): Job {
  return {
    id: asString(row.id),
    type: asString(row.type),
    personaId: row.persona_id == null ? null : asString(row.persona_id),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    status: asString(row.status, "pending") as JobStatus,
    attempts: Number(row.attempts ?? 0),
    lastError: asString(row.last_error),
    result: parseJson<unknown>(row.result_json, {}),
    runAfter: row.run_after == null ? null : asString(row.run_after),
    cancelRequested: asBoolean(row.cancel_requested),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    finishedAt: row.finished_at == null ? null : asString(row.finished_at),
  };
}

export class JobRepository {
  constructor(private readonly db: DB) {}

  create(input: {
    type: string;
    personaId?: string | null;
    payload?: Record<string, unknown>;
    runAfter?: string | null;
    id?: string;
  }): Job {
    const id = input.id ?? `job_${randomUUID()}`;
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO jobs
          (id, type, persona_id, payload_json, status, attempts, last_error, run_after, created_at, updated_at)
         VALUES (?,?,?,?, 'pending', 0, '', ?, ?, ?)`,
      )
      .run(
        id,
        input.type,
        input.personaId ?? null,
        JSON.stringify(input.payload ?? {}),
        input.runAfter ?? null,
        now,
        now,
      );
    return this.get(id) as Job;
  }

  get(id: string): Job | null {
    const row = this.db
      .prepare("SELECT * FROM jobs WHERE id=?")
      .get(id) as Row | undefined;
    return row ? mapJob(row) : null;
  }

  list(options: {
    personaId?: string;
    status?: string;
    limit?: number;
  } = {}): Job[] {
    const where = ["1=1"];
    const params: Array<string | number> = [];
    if (options.personaId) {
      where.push("persona_id=?");
      params.push(options.personaId);
    }
    if (options.status) {
      where.push("status=?");
      params.push(options.status);
    }
    params.push(Math.min(Math.max(options.limit ?? 50, 1), 200));
    return (
      this.db
        .prepare(
          `SELECT * FROM jobs WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ?`,
        )
        .all(...params) as Row[]
    ).map(mapJob);
  }

  claimNext(now = nowIso()): Job | null {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(
          `SELECT * FROM jobs
           WHERE status='pending' AND (run_after IS NULL OR run_after <= ?)
           ORDER BY created_at LIMIT 1`,
        )
        .get(now) as Row | undefined;
      if (!row) {
        this.db.exec("COMMIT");
        return null;
      }
      const result = this.db
        .prepare(
          "UPDATE jobs SET status='running', attempts=attempts+1, cancel_requested=0, updated_at=? WHERE id=? AND status='pending'",
        )
        .run(nowIso(), asString(row.id));
      if (!Number(result.changes)) {
        this.db.exec("ROLLBACK");
        return null;
      }
      this.db.exec("COMMIT");
      return this.get(asString(row.id));
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  complete(id: string, result: unknown = {}): Job | null {
    this.db
      .prepare(
        "UPDATE jobs SET status='done', result_json=?, last_error='', updated_at=?, finished_at=? WHERE id=?",
      )
      .run(JSON.stringify(result), nowIso(), nowIso(), id);
    return this.get(id);
  }

  fail(
    id: string,
    error: string,
    options: { maxAttempts?: number; retryAfter?: string } = {},
  ): Job | null {
    const job = this.get(id);
    if (!job) return null;
    const maxAttempts = options.maxAttempts ?? 3;
    const canRetry = job.attempts < maxAttempts;
    this.db
      .prepare(
        `UPDATE jobs SET status=?, last_error=?, run_after=?, updated_at=?, finished_at=?
         WHERE id=?`,
      )
      .run(
        canRetry ? "pending" : "failed",
        error.slice(0, 4000),
        canRetry ? options.retryAfter ?? null : null,
        nowIso(),
        canRetry ? null : nowIso(),
        id,
      );
    return this.get(id);
  }

  cancel(id: string): Job | null {
    const job = this.get(id);
    if (!job) return null;
    if (job.status === "running") {
      this.db
        .prepare(
          "UPDATE jobs SET cancel_requested=1, updated_at=? WHERE id=?",
        )
        .run(nowIso(), id);
    } else if (job.status === "pending") {
      this.db
        .prepare(
          "UPDATE jobs SET status='cancelled', finished_at=?, updated_at=? WHERE id=?",
        )
        .run(nowIso(), nowIso(), id);
    }
    return this.get(id);
  }

  markCancelled(id: string): Job | null {
    this.db
      .prepare(
        "UPDATE jobs SET status='cancelled', finished_at=?, updated_at=? WHERE id=?",
      )
      .run(nowIso(), nowIso(), id);
    return this.get(id);
  }

  retry(id: string): Job | null {
    this.db
      .prepare(
        `UPDATE jobs SET status='pending', attempts=0, last_error='', result_json='{}',
         run_after=NULL, cancel_requested=0, finished_at=NULL, updated_at=? WHERE id=?`,
      )
      .run(nowIso(), id);
    return this.get(id);
  }

  recoverRunning(): number {
    const result = this.db
      .prepare(
        "UPDATE jobs SET status='pending', cancel_requested=0, updated_at=? WHERE status='running'",
      )
      .run(nowIso());
    return Number(result.changes);
  }
}
