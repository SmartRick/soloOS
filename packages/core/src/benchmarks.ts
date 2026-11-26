import type { BenchmarkAccount, BenchmarkInput, Persona, Platform, Post } from "@maitian/shared";
import { engagementOf, followersTier, median } from "@maitian/shared";
import type {
  AuthorRepository,
  BenchmarkRepository,
  PersonaRepository,
  PostRepository,
} from "@maitian/db";
import type { DataXAccount, DataXClient, DataXPost } from "@maitian/datax";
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
      cacheTtlMs: 0,
    });
    const account = envelope.data?.item;
    if (!account?.id) throw new Error("DataXAPI 没有返回账号资料");

    const author = normalizeAuthor(platform, account);
    this.authors.upsert(author, account);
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
      const result = await this.sync(benchmark.id);
      return { benchmark: result.benchmark, synced: true };
    } catch (error) {
      return {
        benchmark,
        synced: false,
        syncError: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async sync(id: number): Promise<BenchmarkSyncResult> {
    const benchmark = this.benchmarks.get(id);
    if (!benchmark) throw new Error(`benchmark not found: ${id}`);
    const platform = benchmark.platform;

    const profileEnvelope = await this.datax.call<DataXAccount>(
      profileCapability(platform),
      { id: benchmark.authorId },
      { maxPrice: "0.05", cacheTtlMs: 0 },
    );
    const account = profileEnvelope.data?.item;
    if (!account?.id) throw new Error("DataXAPI 没有返回账号资料");
    const author = normalizeAuthor(platform, account);
    this.authors.upsert(author, account);

    const postsEnvelope = await this.datax.call<DataXPost>(
      postsCapability(platform),
      { id: benchmark.authorId, view: "standard" },
      { maxPrice: "0.05", cacheTtlMs: 0 },
    );
    const items = postsEnvelope.data?.items ?? [];
    for (const item of items) {
      const post = normalizePost(platform, item, "benchmark");
      if (!post.postId) continue;
      if (!post.authorId) post.authorId = benchmark.authorId;
      if (!post.authorName) post.authorName = author.name;
      this.posts.upsert(post, item);
      this.posts.addMetrics(platform, post.postId, post.metrics);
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
