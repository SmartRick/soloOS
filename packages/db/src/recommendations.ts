import type {
  Platform,
  Post,
  Recommendation,
  RecommendationReason,
} from "@maitian/shared";
import {
  asNumber,
  asString,
  nowIso,
  parseJson,
  type DB,
  type Row,
} from "./helpers.js";

export interface RecommendationWithPost extends Recommendation {
  post: Post | null;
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
    metrics: {
      views: asNumber(row.views),
      likes: asNumber(row.likes),
      comments: asNumber(row.comments),
      favorites: asNumber(row.favorites),
      shares: asNumber(row.shares),
    },
    firstSeenAt: asString(row.first_seen_at),
    lastSeenAt: asString(row.last_seen_at),
  };
}

function mapRecommendation(row: Row): RecommendationWithPost {
  const post = row.post_id && row.owner_type != null ? mapPost(row) : null;
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    day: asString(row.day),
    platform: asString(row.platform) as Platform,
    postId: asString(row.post_id),
    score: Number(row.score ?? 0),
    reasons: parseJson<RecommendationReason[]>(row.reasons_json, []),
    status: asString(row.status, "new") as Recommendation["status"],
    createdAt: asString(row.created_at),
    post,
  };
}

const SELECT = `
SELECT r.*,
  p.owner_type, p.author_id, p.author_name, p.title, p.text, p.url, p.type,
  p.published_at, p.duration, p.cover_url, p.hashtags, p.first_seen_at, p.last_seen_at,
  m.views, m.likes, m.comments, m.favorites, m.shares
FROM recommendations r
LEFT JOIN posts p ON p.platform = r.platform AND p.post_id = r.post_id
LEFT JOIN post_metrics m ON m.platform = p.platform AND m.post_id = p.post_id
  AND m.collected_at = (
    SELECT MAX(collected_at) FROM post_metrics
    WHERE platform = p.platform AND post_id = p.post_id
  )
`;

export class RecommendationRepository {
  constructor(private readonly db: DB) {}

  replaceForDay(
    personaId: string,
    day: string,
    items: Array<{
      platform: Platform;
      postId: string;
      score: number;
      reasons: RecommendationReason[];
    }>,
  ): void {
    this.db.exec("BEGIN");
    try {
      const insert = this.db.prepare(
        `INSERT INTO recommendations (persona_id, day, platform, post_id, score, reasons_json, status, created_at)
         VALUES (?,?,?,?,?,?, COALESCE((SELECT status FROM recommendations WHERE persona_id=? AND platform=? AND post_id=? ORDER BY day DESC LIMIT 1),'new'), ?)
         ON CONFLICT(persona_id,day,platform,post_id) DO UPDATE SET score=excluded.score,reasons_json=excluded.reasons_json`,
      );
      for (const item of items) {
        insert.run(
          personaId,
          day,
          item.platform,
          item.postId,
          item.score,
          JSON.stringify(item.reasons),
          personaId,
          item.platform,
          item.postId,
          nowIso(),
        );
      }
      // Refresh unreviewed candidates while retaining saved/ignored feedback and existing IDs.
      this.db
        .prepare(
          `DELETE FROM recommendations
        WHERE persona_id=? AND day=? AND status='new'
        AND (platform || ':' || post_id) NOT IN (SELECT value FROM json_each(?))`,
        )
        .run(
          personaId,
          day,
          JSON.stringify(
            items.map((item) => item.platform + ":" + item.postId),
          ),
        );
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  ignoredKeys(personaId: string): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT platform, post_id FROM recommendations
          WHERE persona_id=? AND status='ignored'`,
      )
      .all(personaId) as Array<{ platform?: string; post_id?: string }>;
    return new Set(rows.map((row) => `${row.platform}:${row.post_id}`));
  }

  list(personaId: string, day?: string): RecommendationWithPost[] {
    const targetDay =
      day ??
      (
        this.db
          .prepare(
            "SELECT MAX(day) AS day FROM recommendations WHERE persona_id=?",
          )
          .get(personaId) as { day?: string } | undefined
      )?.day;
    if (!targetDay) return [];
    return (
      this.db
        .prepare(
          `${SELECT} WHERE r.persona_id=? AND r.day=? ORDER BY r.score DESC, r.id`,
        )
        .all(personaId, targetDay) as Row[]
    ).map(mapRecommendation);
  }

  get(id: number): RecommendationWithPost | null {
    const row = this.db.prepare(`${SELECT} WHERE r.id=?`).get(id) as
      | Row
      | undefined;
    return row ? mapRecommendation(row) : null;
  }

  setStatus(id: number, status: Recommendation["status"]): void {
    const item = this.get(id);
    if (item)
      this.db
        .prepare(
          "UPDATE recommendations SET status=? WHERE persona_id=? AND platform=? AND post_id=?",
        )
        .run(status, item.personaId, item.platform, item.postId);
  }

  days(personaId: string): string[] {
    return (
      this.db
        .prepare(
          "SELECT DISTINCT day FROM recommendations WHERE persona_id=? ORDER BY day DESC",
        )
        .all(personaId) as { day: string }[]
    ).map((row) => row.day);
  }
}
