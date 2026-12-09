import { asNumber, asString, nowIso, parseJson, type DB, type Row } from "./helpers.js";

export interface DataXCallRow {
  id: number;
  requestId: string;
  capability: string;
  method: string;
  path: string;
  params: Record<string, unknown>;
  status: "running" | "ok" | "error";
  code: string;
  httpStatus: number | null;
  amountUsd: number;
  balanceAfter: number | null;
  response: unknown;
  responsePath: string;
  idempotencyKey: string;
  source: string;
  endUser: string;
  error: unknown;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface MediaAssetRow {
  id: number;
  platform: string;
  postId: string;
  kind: string;
  sourceUrl: string;
  urlHash: string;
  path: string;
  mime: string;
  bytes: number;
  sha256: string;
  downloadedAt: string;
  expiresAt: string | null;
  metadata: Record<string, unknown>;
}

function mapCall(row: Row): DataXCallRow {
  return {
    id: Number(row.id),
    requestId: asString(row.request_id),
    capability: asString(row.capability),
    method: asString(row.method),
    path: asString(row.path),
    params: parseJson<Record<string, unknown>>(row.params_json, {}),
    status: asString(row.status, "running") as DataXCallRow["status"],
    code: asString(row.code),
    httpStatus: asNumber(row.http_status),
    amountUsd: Number(row.amount_usd ?? 0),
    balanceAfter: asNumber(row.balance_after),
    response: parseJson<unknown>(row.response_json, {}),
    responsePath: asString(row.response_path),
    idempotencyKey: asString(row.idempotency_key),
    source: asString(row.source),
    endUser: asString(row.end_user),
    error: parseJson<unknown>(row.error_json, {}),
    startedAt: asString(row.started_at),
    finishedAt: row.finished_at == null ? null : asString(row.finished_at),
    durationMs: asNumber(row.duration_ms),
  };
}

function mapMedia(row: Row): MediaAssetRow {
  return {
    id: Number(row.id),
    platform: asString(row.platform),
    postId: asString(row.post_id),
    kind: asString(row.kind, "video"),
    sourceUrl: asString(row.source_url),
    urlHash: asString(row.url_hash),
    path: asString(row.path),
    mime: asString(row.mime),
    bytes: Number(row.bytes ?? 0),
    sha256: asString(row.sha256),
    downloadedAt: asString(row.downloaded_at),
    expiresAt: row.expires_at == null ? null : asString(row.expires_at),
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
  };
}

export class DataXArchiveRepository {
  constructor(private readonly db: DB) {}

  startCall(input: {
    capability: string;
    method: string;
    path: string;
    params: Record<string, unknown>;
    idempotencyKey?: string;
    source?: string;
    endUser?: string;
  }): number {
    const result = this.db
      .prepare(
        `INSERT INTO datax_calls
          (capability, method, path, params_json, status, idempotency_key, source, end_user, started_at)
         VALUES (?,?,?,?, 'running', ?,?,?,?)`,
      )
      .run(
        input.capability,
        input.method,
        input.path,
        JSON.stringify(input.params),
        input.idempotencyKey ?? "",
        input.source ?? "",
        input.endUser ?? "",
        nowIso(),
      );
    return Number(result.lastInsertRowid);
  }

  finishCall(
    id: number,
    patch: {
      requestId?: string;
      status: "ok" | "error";
      code?: string;
      httpStatus?: number;
      amountUsd?: number;
      balanceAfter?: number | null;
      response?: unknown;
      responsePath?: string;
      error?: unknown;
      durationMs?: number;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE datax_calls SET
          request_id=?, status=?, code=?, http_status=?, amount_usd=?, balance_after=?,
          response_json=?, response_path=?, error_json=?, finished_at=?, duration_ms=?
         WHERE id=?`,
      )
      .run(
        patch.requestId ?? "",
        patch.status,
        patch.code ?? "",
        patch.httpStatus ?? null,
        patch.amountUsd ?? 0,
        patch.balanceAfter ?? null,
        JSON.stringify(patch.response ?? {}),
        patch.responsePath ?? "",
        JSON.stringify(patch.error ?? {}),
        nowIso(),
        patch.durationMs ?? null,
        id,
      );
  }

  listCalls(options: { capability?: string; status?: string; query?: string; limit?: number; offset?: number } = {}): DataXCallRow[] {
    const params: Array<string | number> = [];
    const where: string[] = [];
    if (options.capability) {
      where.push("capability = ?");
      params.push(options.capability);
    }
    if (options.status && ["ok", "error", "running"].includes(options.status)) {
      where.push("status = ?");
      params.push(options.status);
    }
    if (options.query) {
      where.push("(capability LIKE ? OR params_json LIKE ? OR response_json LIKE ?)");
      const q = `%${options.query}%`;
      params.push(q, q, q);
    }
    let sql = "SELECT * FROM datax_calls";
    if (where.length) sql += ` WHERE ${where.join(" AND ")}`;
    sql += " ORDER BY id DESC LIMIT ? OFFSET ?";
    params.push(options.limit ?? 50, options.offset ?? 0);
    return (this.db.prepare(sql).all(...params) as Row[]).map(mapCall);
  }

  deleteCall(id: number): DataXCallRow | null {
    const existing = this.getCall(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM datax_calls WHERE id=?").run(id);
    return existing;
  }

  purgeCallsBefore(cutoffIso: string): DataXCallRow[] {
    const rows = (
      this.db
        .prepare("SELECT * FROM datax_calls WHERE started_at < ? AND status != 'running'")
        .all(cutoffIso) as Row[]
    ).map(mapCall);
    if (rows.length) {
      this.db
        .prepare("DELETE FROM datax_calls WHERE started_at < ? AND status != 'running'")
        .run(cutoffIso);
    }
    return rows;
  }

  deleteMedia(id: number): MediaAssetRow | null {
    const existing = this.getMedia(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM media_assets WHERE id=?").run(id);
    return existing;
  }

  getCall(id: number): DataXCallRow | null {
    const row = this.db.prepare("SELECT * FROM datax_calls WHERE id = ?").get(id) as Row | undefined;
    return row ? mapCall(row) : null;
  }

  spendToday(day = new Date().toISOString().slice(0, 10)): number {
    const row = this.db.prepare("SELECT COALESCE(SUM(usd),0) AS usd FROM datax_spend WHERE day=?").get(day) as
      | { usd?: number }
      | undefined;
    return Number(row?.usd ?? 0);
  }

  addSpend(day: string, capability: string, usd: number): void {
    this.db
      .prepare(
        `INSERT INTO datax_spend (day, capability, calls, usd) VALUES (?,?,1,?)
         ON CONFLICT(day, capability) DO UPDATE SET calls=calls+1, usd=usd+excluded.usd`,
      )
      .run(day, capability, usd);
  }

  spendByCapability(day = new Date().toISOString().slice(0, 10)): Array<{ capability: string; calls: number; usd: number }> {
    return (
      this.db
        .prepare("SELECT capability, calls, usd FROM datax_spend WHERE day=? ORDER BY usd DESC")
        .all(day) as Row[]
    ).map((row) => ({
      capability: asString(row.capability),
      calls: Number(row.calls ?? 0),
      usd: Number(row.usd ?? 0),
    }));
  }

  getCache(capability: string, paramsHash: string): unknown | null {
    const row = this.db
      .prepare("SELECT response_json, expires_at FROM datax_cache WHERE capability=? AND params_hash=?")
      .get(capability, paramsHash) as Row | undefined;
    if (!row) return null;
    const expiresAt = row.expires_at == null ? null : asString(row.expires_at);
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
      this.db.prepare("DELETE FROM datax_cache WHERE capability=? AND params_hash=?").run(capability, paramsHash);
      return null;
    }
    return parseJson<unknown>(row.response_json, null);
  }

  setCache(capability: string, paramsHash: string, response: unknown, ttlMs: number): void {
    const fetchedAt = nowIso();
    const expiresAt = ttlMs > 0 ? new Date(Date.now() + ttlMs).toISOString() : null;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO datax_cache (capability, params_hash, response_json, fetched_at, expires_at)
         VALUES (?,?,?,?,?)`,
      )
      .run(capability, paramsHash, JSON.stringify(response), fetchedAt, expiresAt);
  }

  recordMedia(input: {
    platform: string;
    postId: string;
    kind: string;
    sourceUrl: string;
    urlHash: string;
    path: string;
    mime: string;
    bytes: number;
    sha256: string;
    expiresAt?: string | null;
    metadata?: Record<string, unknown>;
  }): MediaAssetRow {
    this.db
      .prepare(
        `INSERT INTO media_assets
          (platform, post_id, kind, source_url, url_hash, path, mime, bytes, sha256, downloaded_at, expires_at, metadata_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(platform, post_id, url_hash) DO UPDATE SET
           path=excluded.path, mime=excluded.mime, bytes=excluded.bytes, sha256=excluded.sha256,
           downloaded_at=excluded.downloaded_at, expires_at=excluded.expires_at, metadata_json=excluded.metadata_json`,
      )
      .run(
        input.platform,
        input.postId,
        input.kind,
        input.sourceUrl,
        input.urlHash,
        input.path,
        input.mime,
        input.bytes,
        input.sha256,
        nowIso(),
        input.expiresAt ?? null,
        JSON.stringify(input.metadata ?? {}),
      );
    const row = this.db
      .prepare("SELECT * FROM media_assets WHERE platform=? AND post_id=? AND url_hash=?")
      .get(input.platform, input.postId, input.urlHash) as Row;
    return mapMedia(row);
  }

  getMediaByHash(platform: string, postId: string, urlHash: string): MediaAssetRow | null {
    const row = this.db
      .prepare("SELECT * FROM media_assets WHERE platform=? AND post_id=? AND url_hash=?")
      .get(platform, postId, urlHash) as Row | undefined;
    return row ? mapMedia(row) : null;
  }

  getMedia(id: number): MediaAssetRow | null {
    const row = this.db.prepare("SELECT * FROM media_assets WHERE id=?").get(id) as Row | undefined;
    return row ? mapMedia(row) : null;
  }

  listMedia(options: { platform?: string; postId?: string; limit?: number; offset?: number } = {}): MediaAssetRow[] {
    const params: Array<string | number> = [];
    const where: string[] = [];
    if (options.platform) {
      where.push("platform = ?");
      params.push(options.platform);
    }
    if (options.postId) {
      where.push("post_id = ?");
      params.push(options.postId);
    }
    let sql = "SELECT * FROM media_assets";
    if (where.length) sql += ` WHERE ${where.join(" AND ")}`;
    sql += " ORDER BY id DESC LIMIT ? OFFSET ?";
    params.push(options.limit ?? 100, options.offset ?? 0);
    return (this.db.prepare(sql).all(...params) as Row[]).map(mapMedia);
  }
}
