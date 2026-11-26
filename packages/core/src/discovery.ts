import type {
  Persona,
  Platform,
  Post,
  RecommendationReason,
} from "@maitian/shared";
import { engagementOf, median } from "@maitian/shared";
import type {
  AuthorRepository,
  BenchmarkRepository,
  PersonaRepository,
  PostRepository,
  RecommendationRepository,
} from "@maitian/db";
import type { DataXClient, DataXPost } from "@maitian/datax";
import { normalizePost } from "@maitian/datax";

export interface DiscoverResult {
  collected: number;
  recommendations: number;
  day: string;
  sources: string[];
}

function dayKey(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(
    new Date(),
  );
}

function ageDays(publishedAt: string | null): number {
  if (!publishedAt) return 14;
  const time = Date.parse(publishedAt);
  if (!Number.isFinite(time)) return 14;
  return Math.max(0, (Date.now() - time) / 86_400_000);
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function rawFollowers(raw: Record<string, unknown>): number | null {
  const author = raw.author as Record<string, unknown> | undefined;
  const value = author?.followers;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function keywordHits(text: string, keywords: string[]): string[] {
  const lower = text.toLowerCase();
  return keywords.filter(
    (keyword) => keyword && lower.includes(keyword.toLowerCase()),
  );
}

export class DiscoveryService {
  constructor(
    private readonly personas: PersonaRepository,
    private readonly benchmarks: BenchmarkRepository,
    private readonly authors: AuthorRepository,
    private readonly posts: PostRepository,
    private readonly recommendations: RecommendationRepository,
    private readonly datax: DataXClient,
  ) {}

  async collect(
    personaId: string,
    platforms: Platform[] = ["douyin", "xiaohongshu"],
  ): Promise<DiscoverResult> {
    const persona = this.personas.get(personaId);
    if (!persona) throw new Error(`persona not found: ${personaId}`);
    let collected = 0;
    const sources: string[] = [];
    const primaryKeyword = persona.keywords.find(
      (keyword) => keyword.kind !== "exclude",
    )?.keyword;

    if (platforms.includes("douyin")) {
      const result = primaryKeyword
        ? await this.datax.call<DataXPost>(
            "douyin.videos.search",
            {
              query: primaryKeyword,
              sort: "popular",
              published_within: "week",
              view: "standard",
            },
            { maxPrice: "0.05", cacheTtlMs: 0 },
          )
        : await this.datax.call<DataXPost>(
            "douyin.videos.trending",
            { board: "low_fan", view: "standard" },
            { maxPrice: "0.01", cacheTtlMs: 0 },
          );
      const items = result.data?.items ?? [];
      for (const item of items) {
        const post = normalizePost("douyin", item, "benchmark");
        const realAuthor = post.authorId;
        post.authorId = primaryKeyword
          ? `search:${realAuthor || post.authorName || "unknown"}`
          : `trending:${post.authorName || "unknown"}`;
        this.posts.upsert(post, item);
        this.posts.addMetrics("douyin", post.postId, post.metrics);
        collected += 1;
      }
      sources.push(
        primaryKeyword ? `抖音搜索：${primaryKeyword}` : "抖音低粉爆款榜",
      );
    }

    if (platforms.includes("xiaohongshu")) {
      const result = await this.datax.call<DataXPost>(
        "xiaohongshu.pgy.notes.trending",
        {
          board: "hot",
          window: "7d",
          view: "standard",
          ...(primaryKeyword ? { query: primaryKeyword } : {}),
        },
        { maxPrice: "0.05", cacheTtlMs: 0 },
      );
      const items = result.data?.items ?? [];
      for (const item of items) {
        const post = normalizePost("xiaohongshu", item, "benchmark");
        const realAuthor = (item.author as { id?: string } | undefined)?.id;
        post.authorId = realAuthor
          ? `pgy:${realAuthor}`
          : `pgy:${post.authorName || "unknown"}`;
        this.posts.upsert(post, item);
        this.posts.addMetrics("xiaohongshu", post.postId, post.metrics);
        collected += 1;
      }
      sources.push(
        primaryKeyword ? `小红书热门：${primaryKeyword}` : "小红书蒲公英热门",
      );
    }

    const recommendations = await this.recommend(personaId);
    return {
      collected,
      recommendations: recommendations.length,
      day: dayKey(),
      sources,
    };
  }

  async recommend(
    personaId: string,
  ): Promise<
    Array<{
      platform: Platform;
      postId: string;
      score: number;
      reasons: RecommendationReason[];
    }>
  > {
    const persona = this.personas.get(personaId);
    if (!persona) throw new Error(`persona not found: ${personaId}`);
    const benchmarkAuthors = new Set(
      this.benchmarks
        .list(personaId)
        .map((item) => `${item.platform}:${item.authorId}`),
    );
    const excluded = persona.keywords
      .filter((keyword) => keyword.kind === "exclude")
      .map((keyword) => keyword.keyword);
    const candidates = this.posts
      .recent(400)
      .filter(
        (post) =>
          keywordHits(`${post.title}\n${post.text}`, excluded).length === 0,
      )
      .filter(
        (post) =>
          benchmarkAuthors.has(`${post.platform}:${post.authorId}`) ||
          post.authorId.startsWith("trending:") ||
          post.authorId.startsWith("search:") ||
          post.authorId.startsWith("pgy:"),
      )
      .slice(0, 120);

    const scored = candidates
      .map((post) => this.scorePost(persona, post))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 15);

    this.recommendations.replaceForDay(
      personaId,
      dayKey(),
      scored.map((item) => ({
        platform: item.post.platform,
        postId: item.post.postId,
        score: item.score,
        reasons: item.reasons,
      })),
    );
    return scored.map((item) => ({
      platform: item.post.platform,
      postId: item.post.postId,
      score: item.score,
      reasons: item.reasons,
    }));
  }

  private scorePost(
    persona: Persona,
    post: Post,
  ): { post: Post; score: number; reasons: RecommendationReason[] } {
    const raw = this.posts.raw(post.platform, post.postId);
    const followers =
      rawFollowers(raw) ??
      this.authors.get(post.platform, post.authorId)?.followers ??
      null;
    const eng = engagementOf(post.metrics);
    const views = post.metrics.views ?? null;
    const age = ageDays(post.publishedAt);

    const authorBaseline = median(
      this.posts
        .listByAuthor(post.platform, post.authorId, 30)
        .map((item) => engagementOf(item.metrics))
        .filter((value) => value > 0),
    );
    const outlier =
      authorBaseline > 0
        ? eng / authorBaseline
        : followers && followers > 0
          ? (post.metrics.likes ?? 0) / followers
          : 1;
    const engagementRate =
      views && views > 0
        ? eng / views
        : followers && followers > 0
          ? eng / followers
          : 0;

    const keywords = persona.keywords
      .filter((keyword) => keyword.kind !== "exclude")
      .map((keyword) => keyword.keyword);
    const hits = keywordHits(`${post.title}\n${post.text}`, keywords);
    const topicFit = keywords.length
      ? clamp01(hits.length / Math.max(2, keywords.length * 0.35))
      : 0.4;

    const targetMin = persona.targetFollowersMin ?? 0;
    const targetMax = persona.targetFollowersMax ?? Number.POSITIVE_INFINITY;
    let tierFit = 0.5;
    if (followers != null) {
      if (followers >= targetMin && followers <= targetMax) tierFit = 1;
      else {
        const distance =
          followers < targetMin
            ? Math.log10(Math.max(targetMin, 1)) -
              Math.log10(Math.max(followers, 1))
            : Math.log10(Math.max(followers, 1)) -
              Math.log10(Math.max(targetMax, 1));
        tierFit = clamp01(1 - distance / 2);
      }
    }

    const outlierScore = clamp01(
      Math.log1p(Math.max(outlier, 0)) / Math.log1p(6),
    );
    const engagementScore = clamp01(engagementRate / 0.08);
    const freshness = Math.exp(-age / 7);
    const sourceBoost = post.authorId.startsWith("trending:")
      ? 1
      : post.authorId.startsWith("search:") || post.authorId.startsWith("pgy:")
        ? 0.75
        : 0.4;

    const score =
      100 *
      (0.3 * outlierScore +
        0.2 * engagementScore +
        0.2 * topicFit +
        0.15 * tierFit +
        0.1 * freshness +
        0.05 * sourceBoost);

    const reasons: RecommendationReason[] = [];
    if (post.authorId.startsWith("trending:")) {
      reasons.push({
        code: "low_fan_breakout_board",
        label: "来自抖音低粉爆款榜：小体量账号的高播放内容",
        weight: 0.3,
        evidence: {
          board: "low_fan",
          followers,
          likes: post.metrics.likes,
          views,
        },
      });
    }
    if (post.authorId.startsWith("search:")) {
      const keyword = persona.keywords.find(
        (item) => item.kind !== "exclude",
      )?.keyword;
      reasons.push({
        code: "keyword_search",
        label: keyword
          ? `来自「${keyword}」的近期热门搜索`
          : "来自关键词近期热门搜索",
        weight: 0.25,
        evidence: {
          query: keyword,
          followers,
          likes: post.metrics.likes,
          views,
        },
      });
    }
    if (post.authorId.startsWith("pgy:")) {
      reasons.push({
        code: "pgy_trending",
        label: "来自小红书蒲公英热门内容广场",
        weight: 0.2,
        evidence: { followers, likes: post.metrics.likes, views },
      });
    }
    if (authorBaseline > 0 && outlier >= 2) {
      reasons.push({
        code: "author_outlier",
        label: `互动量是作者近 30 条基线的 ${outlier.toFixed(1)} 倍`,
        weight: 0.3,
        evidence: { engagement: eng, authorBaseline, outlier },
      });
    }
    if (engagementRate >= 0.05) {
      reasons.push({
        code: "high_engagement",
        label: `互动率 ${(engagementRate * 100).toFixed(1)}%`,
        weight: 0.2,
        evidence: { engagementRate, views, engagement: eng },
      });
    }
    if (hits.length > 0) {
      reasons.push({
        code: "topic_match",
        label: `命中画像关键词：${hits.slice(0, 4).join("、")}`,
        weight: 0.2,
        evidence: { keywords: hits, topicFit },
      });
    }
    if (followers != null && tierFit >= 0.75) {
      reasons.push({
        code: "tier_fit",
        label: `作者 ${followers.toLocaleString("zh-CN")} 粉，接近画像目标体量`,
        weight: 0.15,
        evidence: { followers, targetMin, targetMax, tierFit },
      });
    }
    if (age <= 3) {
      reasons.push({
        code: "fresh",
        label: `近 ${Math.max(1, Math.round(age))} 天发布`,
        weight: 0.1,
        evidence: { publishedAt: post.publishedAt, ageDays: age },
      });
    }
    if (reasons.length < 2) {
      reasons.push({
        code: "editorial_review",
        label: "题材相关，建议人工快速判断是否可复刻",
        weight: 0.1,
        evidence: { topicFit, source: post.platform },
      });
    }

    return { post, score: Math.round(score * 10) / 10, reasons };
  }
}
