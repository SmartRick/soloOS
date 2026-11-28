import type { ContentAnalysis, Platform } from "@maitian/shared";
import { asNumber, asString, nowIso, parseJson, type DB, type Row } from "./helpers.js";

function map(row: Row): ContentAnalysis {
  return {
    id: Number(row.id),
    platform: asString(row.platform) as Platform,
    postId: asString(row.post_id),
    version: asString(row.version),
    model: asString(row.model),
    transcript: asString(row.transcript),
    srt: asString(row.srt),
    features: parseJson<Record<string, unknown>>(row.features_json, {}),
    analysis: parseJson<Record<string, unknown>>(row.analysis_json, {}),
    confidence: asNumber(row.confidence),
    createdAt: asString(row.created_at),
  };
}

export class ContentAnalysisRepository {
  constructor(private readonly db: DB) {}

  save(input: {
    platform: Platform;
    postId: string;
    version?: string;
    model?: string;
    transcript: string;
    srt?: string;
    features?: Record<string, unknown>;
    analysis?: Record<string, unknown>;
    confidence?: number | null;
  }): ContentAnalysis {
    const version = input.version ?? "v1";
    this.db
      .prepare(
        `INSERT INTO content_analysis
          (platform, post_id, version, model, transcript, srt, features_json, analysis_json, confidence, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(platform, post_id, version) DO UPDATE SET
           model=excluded.model, transcript=excluded.transcript, srt=excluded.srt,
           features_json=excluded.features_json, analysis_json=excluded.analysis_json,
           confidence=excluded.confidence, created_at=excluded.created_at`,
      )
      .run(
        input.platform,
        input.postId,
        version,
        input.model ?? "",
        input.transcript,
        input.srt ?? "",
        JSON.stringify(input.features ?? {}),
        JSON.stringify(input.analysis ?? {}),
        input.confidence ?? null,
        nowIso(),
      );
    return this.get(input.platform, input.postId) as ContentAnalysis;
  }

  get(platform: Platform, postId: string): ContentAnalysis | null {
    const row = this.db
      .prepare(
        "SELECT * FROM content_analysis WHERE platform=? AND post_id=? ORDER BY created_at DESC LIMIT 1",
      )
      .get(platform, postId) as Row | undefined;
    return row ? map(row) : null;
  }
}
