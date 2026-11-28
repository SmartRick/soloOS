import type { MediaArchive } from "@maitian/datax";
import type { AuthorRepository, PostRepository } from "@maitian/db";
import type { Post, PostAuthor } from "@maitian/shared";

function isLocal(url: string): boolean {
  return url.startsWith("/api/archive/media/") || url.startsWith("/api/attachments/");
}

/**
 * Persist remote cover/avatar URLs into the local media archive so cards keep
 * working after DataX CDN signatures expire.
 */
export class ImageStore {
  constructor(
    private readonly media: MediaArchive,
    private readonly authors: AuthorRepository,
    private readonly posts: PostRepository,
  ) {}

  async persistPostCover(post: Post): Promise<string> {
    return this.persistCover(post.platform, post.postId, post.coverUrl);
  }

  async persistCover(
    platform: Post["platform"],
    postId: string,
    coverUrl: string,
  ): Promise<string> {
    if (!coverUrl || isLocal(coverUrl)) return coverUrl;
    try {
      const asset = await this.media.download({
        url: coverUrl,
        platform,
        postId,
        kind: "cover",
        maxBytes: 12 * 1024 * 1024,
        metadata: { source: "cover" },
      });
      const url = `/api/archive/media/${asset.id}/file`;
      this.posts.setCover(platform, postId, url);
      return url;
    } catch {
      return coverUrl;
    }
  }

  async persistAuthorAvatar(author: PostAuthor): Promise<string> {
    if (!author.avatarUrl || isLocal(author.avatarUrl)) return author.avatarUrl;
    try {
      const asset = await this.media.download({
        url: author.avatarUrl,
        platform: author.platform,
        postId: `avatar_${author.authorId}`,
        kind: "avatar",
        maxBytes: 4 * 1024 * 1024,
        metadata: { source: "avatar" },
      });
      const url = `/api/archive/media/${asset.id}/file`;
      this.authors.setAvatar(author.platform, author.authorId, url);
      return url;
    } catch {
      return author.avatarUrl;
    }
  }

  async persistPost(post: Omit<Post, "firstSeenAt" | "lastSeenAt">) {
    const coverUrl = await this.persistPostCover({
      ...post,
      firstSeenAt: "",
      lastSeenAt: "",
    });
    return { ...post, coverUrl };
  }

  async persistAuthor(author: PostAuthor) {
    const avatarUrl = await this.persistAuthorAvatar(author);
    return { ...author, avatarUrl };
  }
}

export function isLocalAsset(url: string): boolean {
  return isLocal(url);
}

export function assetUrlForMedia(id: number): string {
  return `/api/archive/media/${id}/file`;
}

