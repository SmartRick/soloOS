import type { BenchmarkAccount, BenchmarkInput, Persona, Platform, Post } from "@maitian/shared";
import { engagementOf, followersTier, median } from "@maitian/shared";
import type {
  AuthorRepository,
  BenchmarkRepository,
  PersonaRepository,
  PostRepository,
} from "@maitian/db";
import type { DataXAccount, DataXClient, DataXPost } from "@maitian/datax";
import type { ImageStore } from "./images.js";
import {
  normalizeAuthor,
  normalizePost,
  postsCapability,
  profileCapability,
  resolvePlatformFromUrl,
} from "@maitian/datax";

export interface BenchmarkAddResult {
  benchmark: BenchmarkAccount;
  synced: boolean;
  syncError?: string;
}

export interface BenchmarkSyncResult {
  benchmark: BenchmarkAccount;
  posts: number;
  followers: number | null;
  baselineEngagement: number;
  tier: string;
}

export class BenchmarkService {
  constructor(
    private readonly personas: PersonaRepository,
    private readonly benchmarks: BenchmarkRepository,
    private readonly authors: AuthorRepository,
    private readonly posts: PostRepository,
    private readonly datax: DataXClient,
    private readonly images?: ImageStore,
  ) {}

  list(personaId: string) {
    return this.benchmarks.list(personaId);
  }

  async add(personaId: string, input: BenchmarkInput): Promise<BenchmarkAddResult> {
    const persona = this.personas.get(personaId);
    if (!persona) throw new Error(`persona not found: ${personaId}`);

    const platform = input.platform ?? resolvePlatformFromUrl(input.url ?? "");
    if (!platform) {
      throw new Error("无法识别平台，请显式指定 platform");
    }

    const params: Record<string, unknown> = input.id ? { id: input.id } : { url: input.url };
    const envelope = await this.datax.call<DataXAccount>(profileCapability(platform), params, {
      maxPrice: "0.05",
    });
    const account = envelope.data?.item;
    if (!account?.id) throw new Error("DataXAPI 没有返回账号资料");

    const normalizedAuthor = normalizeAuthor(platform, account);
    const avatarUrl =
      (await this.images?.persistAuthorAvatar(normalizedAuthor)) ??
      normalizedAuthor.avatarUrl;
    const author = { ...normalizedAuthor, avatarUrl };
    this.authors.upsert(author, account);
    this.authors.recordSnapshot(author);
    const benchmark = this.benchmarks.add({
      personaId,
      platform,
      authorId: account.id,
      name: input.name || author.name,
      url: input.url || account.url || author.url,
      followers: author.followers,
      tier: followersTier(author.followers),
      tags: input.tags,
      note: input.note,
    });

    if (!input.sync) return { benchmark, synced: false };

    try {
      const result = await this.sync(benchmark.id, { preloadedAuthor: author });
      return { benchmark: result.benchmark, synced: true };
    } catch (error) {
      return {
        benchmark,
        synced: false,
        syncError: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async sync(
    id: number,
    options: {
      preloadedAuthor?: ReturnType<typeof normalizeAuthor>;
      force?: boolean;
    } = {},
  ): Promise<BenchmarkSyncResult> {
    const benchmark = this.benchmarks.get(id);
    if (!benchmark) throw new Error(`benchmark not found: ${id}`);
    const platform = benchmark.platform;

    let author = options.preloadedAuthor;
    if (!author) {
      const profileEnvelope = await this.datax.call<DataXAccount>(
        profileCapability(platform),
        { id: benchmark.authorId },
        options.force ? { maxPrice: "0.05", cacheTtlMs: 0 } : { maxPrice: "0.05" },
      );
      const account = profileEnvelope.data?.item;
      if (!account?.id) throw new Error("DataXAPI 没有返回账号资料");
      const normalizedAuthor = normalizeAuthor(platform, account);
      const avatarUrl =
        (await this.images?.persistAuthorAvatar(normalizedAuthor)) ??
        normalizedAuthor.avatarUrl;
      author = { ...normalizedAuthor, avatarUrl };
      this.authors.upsert(author, account);
      this.authors.recordSnapshot(author);
    }

    const postsEnvelope = await this.datax.call<DataXPost>(
      postsCapability(platform),
      { id: benchmark.authorId, view: "standard" },
      options.force ? { maxPrice: "0.05", cacheTtlMs: 0 } : { maxPrice: "0.05" },
    );
    const items = postsEnvelope.data?.items ?? [];
    const saved: Array<Omit<Post, "firstSeenAt" | "lastSeenAt">> = [];
    for (const item of items) {
      const post = normalizePost(platform, item, "benchmark");
      if (!post.postId) continue;
      if (!post.authorId) post.authorId = benchmark.authorId;
      if (!post.authorName) post.authorName = author.name;
      const existing = this.posts.get(platform, post.postId);
      if (existing?.coverUrl.startsWith("/api/archive/media/"))
        post.coverUrl = existing.coverUrl;
      this.posts.upsert(post, item);
      this.posts.addMetrics(platform, post.postId, post.metrics);
      this.posts.recordSnapshot(post);
      saved.push(post);
    }
    if (this.images) {
      await Promise.allSettled(
        saved.slice(0, 12).map((post) =>
          this.images!.persistCover(post.platform, post.postId, post.coverUrl),
        ),
      );
    }

    const recent = this.posts.listByAuthor(platform, benchmark.authorId, 50);
    const baseline = median(recent.map((post) => engagementOf(post.metrics)).filter((n) => n > 0));
    const tier = followersTier(author.followers);
    this.benchmarks.markSynced(id, {
      name: benchmark.name || author.name,
      url: benchmark.url || author.url,
      followers: author.followers,
      tier,
      lastProfileAt: new Date().toISOString(),
      lastPostsAt: new Date().toISOString(),
    });

    return {
      benchmark: this.benchmarks.get(id) as BenchmarkAccount,
      posts: items.length,
      followers: author.followers,
      baselineEngagement: baseline,
      tier,
    };
  }

  trend(id: number, days = 30) {
    const benchmark = this.benchmarks.get(id);
    if (!benchmark) throw new Error(`benchmark not found: ${id}`);
    const followers = this.authors.snapshots(
      benchmark.platform,
      benchmark.authorId,
      days,
    );
    const posts = this.posts.listByAuthor(
      benchmark.platform,
      benchmark.authorId,
      20,
    );
    const byDay = new Map<string, number[]>();
    const postSeries = posts.slice(0, 8).map((post) => {
      const snapshots = this.posts.snapshots(
        post.platform,
        post.postId,
        days,
      );
      for (const row of snapshots) {
        const record = row as {
          day: string;
          likes?: number | null;
          comments?: number | null;
          favorites?: number | null;
          shares?: number | null;
          views?: number | null;
        };
        const engagement =
          (record.likes ?? 0) +
          2 * (record.comments ?? 0) +
          2 * (record.favorites ?? 0) +
          3 * (record.shares ?? 0);
        const list = byDay.get(record.day) ?? [];
        list.push(engagement);
        byDay.set(record.day, list);
      }
      return {
        platform: post.platform,
        postId: post.postId,
        title: post.title,
        series: snapshots,
      };
    });
    const engagement = [...byDay.entries()]
      .map(([day, values]) => {
        const sorted = values.sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return {
          day,
          value:
            sorted.length % 2
              ? sorted[mid]!
              : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2,
        };
      })
      .sort((a, b) => a.day.localeCompare(b.day));
    return { followers, engagement, posts: postSeries };
  }

  remove(id: number): void {
    this.benchmarks.remove(id);
  }

  personaOf(benchmark: BenchmarkAccount): Persona | null {
    return this.personas.get(benchmark.personaId);
  }

  async refreshPersona(personaId: string): Promise<Array<{ id: number; ok: boolean; error?: string }>> {
    const results: Array<{ id: number; ok: boolean; error?: string }> = [];
    for (const benchmark of this.benchmarks.list(personaId)) {
      if (!benchmark.active) continue;
      try {
        await this.sync(benchmark.id);
        results.push({ id: benchmark.id, ok: true });
      } catch (error) {
        results.push({
          id: benchmark.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  }
}

export function benchmarkPosts(posts: Post[], platform?: Platform): Post[] {
  return platform ? posts.filter((post) => post.platform === platform) : posts;
}
