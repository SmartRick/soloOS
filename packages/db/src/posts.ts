import type { Platform, Post, PostAuthor, PostMetrics } from "@maitian/shared";

function beijingDay(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(
    new Date(),
  );
}
import {
  asNumber,
  asString,
  nowIso,
  parseJson,
  type DB,
  type Row,
} from "./helpers.js";

function mapMetrics(row: Row): PostMetrics {
  return {
    views: asNumber(row.views),
    likes: asNumber(row.likes),
    comments: asNumber(row.comments),
    favorites: asNumber(row.favorites),
    shares: asNumber(row.shares),
  };
}

function mapPost(row: Row): Post {
  return {
    platform: asString(row.platform) as Platform,
    postId: asString(row.post_id),
    ownerType: asString(row.owner_type, "benchmark") as Post["ownerType"],
    authorId: asString(row.author_id),
    authorName: asString(row.author_name),
    title: asString(row.title),
    text: asString(row.text),
    url: asString(row.url),
    type: asString(row.type, "video"),
    publishedAt: row.published_at == null ? null : asString(row.published_at),
    duration: asNumber(row.duration),
    coverUrl: asString(row.cover_url),
    hashtags: parseJson<string[]>(row.hashtags, []),
    metrics: mapMetrics(row),
    firstSeenAt: asString(row.first_seen_at),
    lastSeenAt: asString(row.last_seen_at),
  };
}

const POST_SELECT = `
SELECT p.*, m.views, m.likes, m.comments, m.favorites, m.shares
FROM posts p
LEFT JOIN post_metrics m
  ON m.platform = p.platform AND m.post_id = p.post_id
 AND m.collected_at = (
   SELECT MAX(collected_at) FROM post_metrics
   WHERE platform = p.platform AND post_id = p.post_id
 )
`;

export class AuthorRepository {
  constructor(private readonly db: DB) {}

  upsert(author: PostAuthor, raw: unknown = {}): void {
    this.db
      .prepare(
        `INSERT INTO post_authors
          (platform, author_id, name, handle, bio, avatar_url, followers, following, posts_count, tier, url, raw_json, last_synced_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(platform, author_id) DO UPDATE SET
           name=excluded.name, handle=excluded.handle, bio=excluded.bio,
           avatar_url=excluded.avatar_url, followers=excluded.followers, following=excluded.following,
           posts_count=excluded.posts_count, tier=excluded.tier, url=excluded.url,
           raw_json=excluded.raw_json, last_synced_at=excluded.last_synced_at`,
      )
      .run(
        author.platform,
        author.authorId,
        author.name,
        author.handle,
        author.bio,
        author.avatarUrl ?? "",
        author.followers,
        author.following,
        author.postsCount,
        author.tier,
        author.url,
        JSON.stringify(raw),
        author.lastSyncedAt ?? nowIso(),
      );
  }

  setAvatar(platform: Platform, authorId: string, avatarUrl: string): void {
    this.db
      .prepare(
        "UPDATE post_authors SET avatar_url=? WHERE platform=? AND author_id=?",
      )
      .run(avatarUrl, platform, authorId);
  }

  get(platform: Platform, authorId: string): PostAuthor | null {
    const row = this.db
      .prepare("SELECT * FROM post_authors WHERE platform=? AND author_id=?")
      .get(platform, authorId) as Row | undefined;
    if (!row) return null;
    return {
      platform: asString(row.platform) as Platform,
      authorId: asString(row.author_id),
      name: asString(row.name),
      handle: asString(row.handle),
      bio: asString(row.bio),
      avatarUrl: asString(row.avatar_url),
      followers: asNumber(row.followers),
      following: asNumber(row.following),
      postsCount: asNumber(row.posts_count),
      tier: asString(row.tier, "unknown"),
      url: asString(row.url),
      lastSyncedAt:
        row.last_synced_at == null ? null : asString(row.last_synced_at),
    };
  }

  recordSnapshot(author: PostAuthor, day = beijingDay()): void {
    this.db
      .prepare(
        `INSERT INTO author_snapshots
          (day, platform, author_id, followers, posts_count, recorded_at)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT(day, platform, author_id) DO UPDATE SET
           followers=excluded.followers, posts_count=excluded.posts_count, recorded_at=excluded.recorded_at`,
      )
      .run(
        day,
        author.platform,
        author.authorId,
        author.followers,
        author.postsCount,
        nowIso(),
      );
  }

  snapshots(platform: Platform, authorId: string, days = 30) {
    return this.db
      .prepare(
        `SELECT day, followers, posts_count AS postsCount, recorded_at AS recordedAt
         FROM author_snapshots WHERE platform=? AND author_id=?
         ORDER BY day DESC LIMIT ?`,
      )
      .all(platform, authorId, Math.min(Math.max(days, 1), 365))
      .reverse();
  }
}

export class PostRepository {
  constructor(private readonly db: DB) {}

  upsert(
    post: Omit<Post, "firstSeenAt" | "lastSeenAt">,
    raw: unknown = {},
  ): void {
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO posts
          (platform, post_id, owner_type, author_id, author_name, title, text, url, type,
           published_at, duration, cover_url, hashtags, raw_json, first_seen_at, last_seen_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(platform, post_id) DO UPDATE SET
           owner_type=excluded.owner_type, author_id=excluded.author_id, author_name=excluded.author_name,
           title=excluded.title, text=excluded.text, url=excluded.url, type=excluded.type,
           published_at=excluded.published_at, duration=excluded.duration, cover_url=excluded.cover_url,
           hashtags=excluded.hashtags, raw_json=excluded.raw_json, last_seen_at=excluded.last_seen_at`,
      )
      .run(
        post.platform,
        post.postId,
        post.ownerType,
        post.authorId,
        post.authorName,
        post.title,
        post.text,
        post.url,
        post.type,
        post.publishedAt,
        post.duration,
        post.coverUrl,
        JSON.stringify(post.hashtags),
        JSON.stringify(raw),
        now,
        now,
      );
  }

  recordSnapshot(
    post: Omit<Post, "firstSeenAt" | "lastSeenAt">,
    day = beijingDay(),
  ): void {
    this.db
      .prepare(
        `INSERT INTO post_snapshots
          (day, platform, post_id, views, likes, comments, favorites, shares)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(day, platform, post_id) DO UPDATE SET
           views=excluded.views, likes=excluded.likes, comments=excluded.comments,
           favorites=excluded.favorites, shares=excluded.shares`,
      )
      .run(
        day,
        post.platform,
        post.postId,
        post.metrics.views,
        post.metrics.likes,
        post.metrics.comments,
        post.metrics.favorites,
        post.metrics.shares,
      );
  }

  snapshots(platform: Platform, postId: string, days = 30) {
    return this.db
      .prepare(
        `SELECT day, views, likes, comments, favorites, shares
         FROM post_snapshots WHERE platform=? AND post_id=?
         ORDER BY day DESC LIMIT ?`,
      )
      .all(platform, postId, Math.min(Math.max(days, 1), 365))
      .reverse();
  }

  addMetrics(
    platform: Platform,
    postId: string,
    metrics: PostMetrics,
    collectedAt = nowIso(),
  ): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO post_metrics
          (platform, post_id, collected_at, views, likes, comments, favorites, shares, extra)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        platform,
        postId,
        collectedAt,
        metrics.views,
        metrics.likes,
        metrics.comments,
        metrics.favorites,
        metrics.shares,
        "{}",
      );
  }

  setCover(platform: Platform, postId: string, coverUrl: string): void {
    this.db
      .prepare("UPDATE posts SET cover_url=? WHERE platform=? AND post_id=?")
      .run(coverUrl, platform, postId);
  }

  get(platform: Platform, postId: string): Post | null {
    const row = this.db
      .prepare(`${POST_SELECT} WHERE p.platform=? AND p.post_id=?`)
      .get(platform, postId) as Row | undefined;
    return row ? mapPost(row) : null;
  }

  listByPersona(personaId: string, limit = 100, platform?: Platform): Post[] {
    const params: Array<string | number> = [personaId];
    let sql = `${POST_SELECT}
      JOIN benchmark_accounts b ON b.platform = p.platform AND b.author_id = p.author_id
      WHERE b.persona_id = ?`;
    if (platform) {
      sql += " AND p.platform = ?";
      params.push(platform);
    }
    sql += " ORDER BY p.published_at DESC LIMIT ?";
    params.push(limit);
    return (this.db.prepare(sql).all(...params) as Row[]).map(mapPost);
  }

  listByAuthor(platform: Platform, authorId: string, limit = 50): Post[] {
    return (
      this.db
        .prepare(
          `${POST_SELECT} WHERE p.platform=? AND p.author_id=? ORDER BY p.published_at DESC LIMIT ?`,
        )
        .all(platform, authorId, limit) as Row[]
    ).map(mapPost);
  }

  recent(limit = 100): Post[] {
    return (
      this.db
        .prepare(`${POST_SELECT} ORDER BY p.last_seen_at DESC LIMIT ?`)
        .all(limit) as Row[]
    ).map(mapPost);
  }

  raw(platform: Platform, postId: string): Record<string, unknown> {
    const row = this.db
      .prepare("SELECT raw_json FROM posts WHERE platform=? AND post_id=?")
      .get(platform, postId) as { raw_json?: string } | undefined;
    return parseJson<Record<string, unknown>>(row?.raw_json, {});
  }

  belongsToPersona(
    personaId: string,
    platform: Platform,
    postId: string,
  ): boolean {
    return Boolean(
      this.db
        .prepare(
          `SELECT 1 FROM posts p WHERE p.platform=? AND p.post_id=? AND (
      EXISTS(SELECT 1 FROM benchmark_accounts b WHERE b.persona_id=? AND b.platform=p.platform AND b.author_id=p.author_id) OR
      EXISTS(SELECT 1 FROM recommendations r WHERE r.persona_id=? AND r.platform=p.platform AND r.post_id=p.post_id) OR
      EXISTS(SELECT 1 FROM library_items l WHERE l.persona_id=? AND l.platform=p.platform AND l.post_id=p.post_id))`,
        )
        .get(platform, postId, personaId, personaId, personaId),
    );
  }

  history(platform: Platform, postId: string) {
    return this.db
      .prepare(
        "SELECT collected_at AS collectedAt,views,likes,comments,favorites,shares FROM post_metrics WHERE platform=? AND post_id=? ORDER BY collected_at DESC LIMIT 60",
      )
      .all(platform, postId)
      .reverse();
  }

  countByPersona(personaId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM posts p
         JOIN benchmark_accounts b ON b.platform=p.platform AND b.author_id=p.author_id
         WHERE b.persona_id=?`,
      )
      .get(personaId) as { n?: number } | undefined;
    return Number(row?.n ?? 0);
  }

  latestMetrics(platform: Platform, postId: string): PostMetrics | null {
    const row = this.db
      .prepare(
        "SELECT * FROM post_metrics WHERE platform=? AND post_id=? ORDER BY collected_at DESC LIMIT 1",
      )
      .get(platform, postId) as Row | undefined;
    return row ? mapMetrics(row) : null;
  }
}
