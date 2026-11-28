import type { BenchmarkAccount, Platform } from "@maitian/shared";
import {
  asBoolean,
  asNumber,
  asString,
  nowIso,
  parseJson,
  type DB,
  type Row,
} from "./helpers.js";

export interface BenchmarkWithAuthor extends BenchmarkAccount {
  authorFollowers: number | null;
  authorTier: string;
  authorAvatar: string;
  postCount: number;
}

function mapBenchmark(row: Row): BenchmarkWithAuthor {
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    platform: asString(row.platform) as Platform,
    authorId: asString(row.author_id),
    name: asString(row.name),
    url: asString(row.url),
    followers: asNumber(row.followers),
    tier: asString(row.tier, "unknown"),
    tags: parseJson<string[]>(row.tags, []),
    note: asString(row.note),
    active: asBoolean(row.active),
    lastProfileAt:
      row.last_profile_at == null ? null : asString(row.last_profile_at),
    lastPostsAt: row.last_posts_at == null ? null : asString(row.last_posts_at),
    createdAt: asString(row.created_at),
    authorFollowers: asNumber(row.author_followers),
    authorTier: asString(row.author_tier, "unknown"),
    authorAvatar: asString(row.author_avatar),
    postCount: Number(row.post_count ?? 0),
  };
}

export class BenchmarkRepository {
  constructor(private readonly db: DB) {}

  list(personaId: string): BenchmarkWithAuthor[] {
    const rows = this.db
      .prepare(
        `SELECT b.*, a.followers AS author_followers, a.tier AS author_tier,
          a.avatar_url AS author_avatar,
          (SELECT COUNT(*) FROM posts p WHERE p.platform = b.platform AND p.author_id = b.author_id) AS post_count
         FROM benchmark_accounts b
         LEFT JOIN post_authors a ON a.platform = b.platform AND a.author_id = b.author_id
         WHERE b.persona_id = ?
         ORDER BY b.created_at`,
      )
      .all(personaId) as Row[];
    return rows.map(mapBenchmark);
  }

  listActive(): BenchmarkWithAuthor[] {
    return (
      this.db
        .prepare("SELECT * FROM benchmark_accounts WHERE active = 1")
        .all() as Row[]
    ).map(mapBenchmark);
  }

  get(id: number): BenchmarkWithAuthor | null {
    const row = this.db
      .prepare(
        `SELECT b.*, a.followers AS author_followers, a.tier AS author_tier,
          a.avatar_url AS author_avatar,
          (SELECT COUNT(*) FROM posts p WHERE p.platform = b.platform AND p.author_id = b.author_id) AS post_count
         FROM benchmark_accounts b
         LEFT JOIN post_authors a ON a.platform = b.platform AND a.author_id = b.author_id
         WHERE b.id = ?`,
      )
      .get(id) as Row | undefined;
    return row ? mapBenchmark(row) : null;
  }

  add(input: {
    personaId: string;
    platform: Platform;
    authorId: string;
    name: string;
    url: string;
    followers: number | null;
    tier: string;
    tags: string[];
    note: string;
  }): BenchmarkWithAuthor {
    this.db
      .prepare(
        `INSERT INTO benchmark_accounts
          (persona_id, platform, author_id, name, url, followers, tier, tags, note, active, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,1,?)
         ON CONFLICT(persona_id, platform, author_id) DO UPDATE SET
           name=excluded.name, url=excluded.url, followers=excluded.followers,
           tier=excluded.tier, tags=excluded.tags, note=excluded.note, active=1`,
      )
      .run(
        input.personaId,
        input.platform,
        input.authorId,
        input.name,
        input.url,
        input.followers,
        input.tier,
        JSON.stringify(input.tags),
        input.note,
        nowIso(),
      );
    const row = this.db
      .prepare(
        "SELECT * FROM benchmark_accounts WHERE persona_id=? AND platform=? AND author_id=?",
      )
      .get(input.personaId, input.platform, input.authorId) as Row;
    return this.get(Number(row.id)) as BenchmarkWithAuthor;
  }

  markSynced(
    id: number,
    patch: {
      name?: string;
      url?: string;
      followers?: number | null;
      tier?: string;
      lastProfileAt?: string;
      lastPostsAt?: string;
    },
  ): void {
    const existing = this.db
      .prepare("SELECT * FROM benchmark_accounts WHERE id=?")
      .get(id) as Row | undefined;
    if (!existing) return;
    this.db
      .prepare(
        `UPDATE benchmark_accounts SET
          name=COALESCE(?, name), url=COALESCE(?, url), followers=COALESCE(?, followers),
          tier=COALESCE(?, tier), last_profile_at=COALESCE(?, last_profile_at),
          last_posts_at=COALESCE(?, last_posts_at)
         WHERE id=?`,
      )
      .run(
        patch.name ?? null,
        patch.url ?? null,
        patch.followers ?? null,
        patch.tier ?? null,
        patch.lastProfileAt ?? null,
        patch.lastPostsAt ?? null,
        id,
      );
  }

  remove(id: number): void {
    this.db.prepare("DELETE FROM benchmark_accounts WHERE id = ?").run(id);
  }

  update(
    id: number,
    patch: { name?: string; tags?: string[]; note?: string; active?: boolean },
  ): BenchmarkWithAuthor | null {
    this.db
      .prepare(
        `UPDATE benchmark_accounts SET name=COALESCE(?,name),tags=COALESCE(?,tags),note=COALESCE(?,note),active=COALESCE(?,active) WHERE id=?`,
      )
      .run(
        patch.name ?? null,
        patch.tags ? JSON.stringify(patch.tags) : null,
        patch.note ?? null,
        patch.active === undefined ? null : Number(patch.active),
        id,
      );
    return this.get(id);
  }
}
