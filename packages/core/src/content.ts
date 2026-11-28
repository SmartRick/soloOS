import type {
  BenchmarkAccount,
  LibraryItem,
  Persona,
  Platform,
  Post,
  PostAuthor,
} from "@maitian/shared";
import { engagementOf, followersTier } from "@maitian/shared";
import type {
  AuthorRepository,
  BenchmarkRepository,
  LibraryRepository,
  PersonaRepository,
  PostRepository,
} from "@maitian/db";
import type {
  DataXAccount,
  DataXClient,
  DataXMedia,
  DataXPost,
} from "@maitian/datax";
import {
  firstHttpUrl,
  looksLikeProfileUrl,
  normalizeAuthor,
  normalizePost,
  postDetailCapability,
  profileCapability,
  resolvePlatformFromUrl,
} from "@maitian/datax";
import type { BenchmarkService } from "./benchmarks.js";
import type { ImageStore } from "./images.js";

export type ContentImportTarget = "library" | "benchmark" | "both";

export interface ContentImportInput {
  url: string;
  target?: ContentImportTarget;
  title?: string;
  notes?: string;
  angle?: string;
  tags?: string[];
  folderId?: number;
  folderName?: string;
  sync?: boolean;
}

export interface ResolvedLink {
  platform: Platform;
  kind: "post" | "profile";
  post: Post | null;
  author: PostAuthor | null;
  raw: unknown;
}

export interface ContentImportResult {
  platform: Platform;
  kind: "post" | "profile";
  post: Post | null;
  author: PostAuthor | null;
  benchmark: BenchmarkAccount | null;
  libraryItem: LibraryItem | null;
  synced: boolean;
  syncError?: string;
  warnings: string[];
}

function mergedTags(author: PostAuthor | null, tags: string[]): string[] {
  const values = [...tags];
  if (author?.tier) values.push(author.tier);
  return [...new Set(values.filter(Boolean))].slice(0, 20);
}

function notesForPost(post: Post, author: PostAuthor | null): string {
  const metrics = post.metrics;
  return [
    `来源：${post.platform}${author?.name ? ` · ${author.name}` : ""}`,
    post.url ? `原帖：${post.url}` : "",
    `互动：赞 ${metrics.likes ?? "-"} / 藏 ${metrics.favorites ?? "-"} / 评 ${metrics.comments ?? "-"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export class ContentService {
  constructor(
    private readonly personas: PersonaRepository,
    private readonly benchmarks: BenchmarkService,
    private readonly benchmarkRepo: BenchmarkRepository,
    private readonly authors: AuthorRepository,
    private readonly posts: PostRepository,
    private readonly library: LibraryRepository,
    private readonly datax: DataXClient,
    private readonly images?: ImageStore,
  ) {}

  private async getProfile(
    value: { url: string } | { id: string },
    platform: Platform,
  ) {
    const envelope = await this.datax.call<DataXAccount>(
      profileCapability(platform),
      value,
      { maxPrice: "0.05", cacheTtlMs: 0 },
    );
    const account = envelope.data?.item;
    if (!account?.id) throw new Error("DataXAPI 没有返回账号资料");
    return { account, raw: account };
  }

  private async getPost(url: string, platform: Platform) {
    const envelope = await this.datax.call<DataXPost>(
      postDetailCapability(platform),
      { url },
      { maxPrice: "0.05", cacheTtlMs: 0 },
    );
    const item = envelope.data?.item;
    if (!item?.id) throw new Error("DataXAPI 没有返回作品内容");
    const normalized = normalizePost(platform, item, "benchmark");
    if (!normalized.postId) throw new Error("DataXAPI 返回的作品缺少 ID");
    this.posts.upsert(normalized, item);
    this.posts.addMetrics(platform, normalized.postId, normalized.metrics);
    const post = this.posts.get(platform, normalized.postId);
    if (!post) throw new Error("作品写入本地失败");
    const author = this.rememberPostAuthor(platform, item, post);
    return { post, author, raw: item };
  }

  private rememberPostAuthor(
    platform: Platform,
    item: DataXPost,
    post: Post,
  ): PostAuthor | null {
    if (!post.authorId) return null;
    const existing = this.authors.get(platform, post.authorId);
    if (existing) return existing;
    const fallback: DataXAccount = {
      id: post.authorId,
      name: item.author?.name,
      username: item.author?.username,
      avatar_url: item.author?.avatar_url,
      metrics: { followers: item.author?.followers ?? null },
    };
    const author = normalizeAuthor(platform, fallback);
    this.authors.upsert(author, item.author ?? {});
    return author;
  }

  async resolve(urlInput: string): Promise<ResolvedLink> {
    const url = firstHttpUrl(urlInput);
    const platform = resolvePlatformFromUrl(url);
    if (!platform)
      throw new Error("无法识别链接平台，请提供小红书、抖音、B 站等公开链接");
    if (!looksLikeProfileUrl(platform, url)) {
      try {
        const result = await this.getPost(url, platform);
        return {
          platform,
          kind: "post",
          post: result.post,
          author: result.author,
          raw: result.raw,
        };
      } catch (postError) {
        // Short share links are ambiguous. Fall through to a profile lookup.
        return this.resolveProfile(url, platform, postError);
      }
    }
    return this.resolveProfile(url, platform);
  }

  private async resolveProfile(
    url: string,
    platform: Platform,
    postError?: unknown,
  ): Promise<ResolvedLink> {
    try {
      const { account, raw } = await this.getProfile({ url }, platform);
      const author = normalizeAuthor(platform, account);
      this.authors.upsert(author, raw);
      return { platform, kind: "profile", post: null, author, raw };
    } catch (error) {
      if (postError) throw postError;
      throw error;
    }
  }

  async importLink(
    personaId: string,
    input: ContentImportInput,
  ): Promise<ContentImportResult> {
    const persona = this.personas.get(personaId);
    if (!persona) throw new Error(`persona not found: ${personaId}`);
    const target = input.target ?? "library";
    const resolved = await this.resolve(input.url);
    const warnings: string[] = [];
    let benchmark: BenchmarkAccount | null = null;
    let libraryItem: LibraryItem | null = null;
    let synced = false;
    let syncError: string | undefined;

    if (resolved.kind === "profile") {
      if (target === "library") {
        throw new Error(
          "这是一个账号主页，不是具体作品。请把 target 设为 benchmark，或提供一条作品链接加入内容库。",
        );
      }
      if (!resolved.author) throw new Error("没有解析到账号资料");
      benchmark = this.upsertBenchmark(
        persona,
        resolved.platform,
        resolved.author,
        {
          url: firstHttpUrl(input.url),
          tags: input.tags ?? [],
          note: input.notes ?? "通过链接导入",
        },
      );
      if (input.sync !== false) {
        try {
          await this.benchmarks.sync(benchmark.id);
          benchmark = this.benchmarkRepo.get(benchmark.id);
          synced = true;
        } catch (error) {
          syncError = error instanceof Error ? error.message : String(error);
          warnings.push("账号已加入对标，但最近作品同步失败：" + syncError);
        }
      }
      return {
        platform: resolved.platform,
        kind: "profile",
        post: null,
        author: resolved.author,
        benchmark,
        libraryItem,
        synced,
        syncError,
        warnings,
      };
    }

    let post = resolved.post;
    if (!post) throw new Error("没有解析到作品内容");
    post = await this.ensureCover(post, resolved.platform, warnings);
    if (this.images)
      post = {
        ...post,
        coverUrl: await this.images.persistCover(
          post.platform,
          post.postId,
          post.coverUrl,
        ),
      };
    let author = resolved.author;
    if (post.authorId) {
      try {
        const { account } = await this.getProfile(
          { id: post.authorId },
          resolved.platform,
        );
        author = normalizeAuthor(resolved.platform, account);
        if (this.images)
          author = {
            ...author,
            avatarUrl: await this.images.persistAuthorAvatar(author),
          };
        this.authors.upsert(author, account);
        this.authors.recordSnapshot(author);
      } catch (error) {
        warnings.push(
          "作者资料读取失败，先使用作品里自带的作者信息：" +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }
    if ((target === "benchmark" || target === "both") && post.authorId) {
      const profile = author ?? resolved.author;
      if (!profile) throw new Error("没有解析到作者资料");
      benchmark = this.upsertBenchmark(persona, resolved.platform, profile, {
        url: profile.url || post.url,
        tags: mergedTags(profile, input.tags ?? []),
        note: input.notes ?? `由作品链接导入：${post.url}`,
      });
      if (input.sync !== false) {
        try {
          await this.benchmarks.sync(benchmark.id);
          benchmark = this.benchmarkRepo.get(benchmark.id);
          synced = true;
        } catch (error) {
          syncError = error instanceof Error ? error.message : String(error);
          warnings.push("对标已建立，但最近作品同步失败：" + syncError);
        }
      }
    }
    if (target === "library" || target === "both") {
      const folderId = this.resolveFolder(
        personaId,
        input.folderId,
        input.folderName,
      );
      const existing = this.library.findBySource(
        personaId,
        resolved.platform,
        post.postId,
      );
      if (existing) {
        libraryItem = existing;
        warnings.push("这条内容已在内容库，未覆盖已有稿件与进度");
      } else {
        libraryItem = this.library.create({
          personaId,
          kind: "inspiration",
          status: "saved",
          title: input.title?.trim() || post.title,
          angle: input.angle ?? "",
          body: "",
          notes: input.notes ?? notesForPost(post, author),
          tags: input.tags ?? [],
          platform: resolved.platform,
          postId: post.postId,
          folderId: folderId ?? undefined,
          coverUrl: post.coverUrl,
        });
      }
    }
    if (target === "benchmark" && !benchmark) {
      warnings.push("没有解析到作者，未能加入对标账号");
    }
    const engagement = engagementOf(post.metrics);
    if (engagement <= 0) warnings.push("这条作品当前没有可用互动数据");
    return {
      platform: resolved.platform,
      kind: "post",
      post,
      author,
      benchmark,
      libraryItem,
      synced,
      syncError,
      warnings,
    };
  }

  private async ensureCover(
    post: Post,
    platform: Platform,
    warnings: string[],
  ): Promise<Post> {
    if (post.coverUrl) return post;
    const capability =
      platform === "douyin"
        ? "douyin.videos.media.get"
        : platform === "xiaohongshu"
          ? "xiaohongshu.notes.media.get"
          : platform === "bilibili"
            ? "bilibili.videos.media.get"
            : "";
    if (!capability) return post;
    try {
      const envelope = await this.datax.call<DataXMedia>(
        capability,
        { id: post.postId },
        { maxPrice: "0.05", cacheTtlMs: 0 },
      );
      const files = envelope.data?.item?.files ?? [];
      const cover = files.find(
        (file) =>
          /cover|image|photo/i.test(file.kind ?? "") ||
          /\.(jpe?g|png|webp)(\?|$)/i.test(file.url),
      );
      if (!cover?.url) return post;
      const { firstSeenAt: _first, lastSeenAt: _last, ...rest } = post;
      this.posts.upsert({ ...rest, coverUrl: cover.url }, { cover: cover.url });
      return this.posts.get(platform, post.postId) ?? { ...post, coverUrl: cover.url };
    } catch (error) {
      warnings.push(
        "封面读取失败，卡片会使用占位封面：" +
          (error instanceof Error ? error.message : String(error)),
      );
      return post;
    }
  }

  private upsertBenchmark(
    persona: Persona,
    platform: Platform,
    author: PostAuthor,
    input: { url: string; tags: string[]; note: string },
  ): BenchmarkAccount {
    const existing = this.benchmarkRepo
      .list(persona.id)
      .find(
        (benchmark) =>
          benchmark.platform === platform &&
          benchmark.authorId === author.authorId,
      );
    if (existing) return existing;
    return this.benchmarkRepo.add({
      personaId: persona.id,
      platform,
      authorId: author.authorId,
      name: author.name || author.authorId,
      url: input.url || author.url,
      followers: author.followers,
      tier: followersTier(author.followers),
      tags: input.tags,
      note: input.note,
    });
  }

  private resolveFolder(
    personaId: string,
    folderId?: number,
    folderName?: string,
  ): number | null {
    if (folderId) {
      const folder = this.library.getFolder(folderId);
      if (!folder || folder.personaId !== personaId)
        throw new Error("文件夹不存在或不属于当前画像");
      return folderId;
    }
    if (!folderName?.trim()) return null;
    const existing = this.library.findFolderByName(personaId, folderName);
    if (existing) return existing.id;
    return this.library.createFolder(personaId, folderName.trim()).id;
  }
}
