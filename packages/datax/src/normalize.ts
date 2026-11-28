import type { Platform, Post, PostAuthor } from "@maitian/shared";
import { DATAX_PLATFORM, followersTier, PLATFORMS } from "@maitian/shared";
import type { DataXAccount, DataXPost } from "./types.js";

export function resolvePlatformFromUrl(value: string): Platform | null {
  const url = value.toLowerCase();
  if (url.includes("xiaohongshu.com") || url.includes("xhslink.com")) return "xiaohongshu";
  if (url.includes("douyin.com")) return "douyin";
  if (url.includes("bilibili.com") || url.includes("b23.tv")) return "bilibili";
  if (url.includes("kuaishou.com")) return "kuaishou";
  if (url.includes("channels.weixin.qq.com")) return "channels";
  if (url.includes("youtube.com") || url.includes("youtu.be")) return "youtube";
  if (url.includes("instagram.com")) return "instagram";
  if (url.includes("threads.com") || url.includes("threads.net")) return "threads";
  if (url.includes("x.com") || url.includes("twitter.com")) return "x";
  return null;
}

export function dataxPlatform(platform: Platform): string {
  return DATAX_PLATFORM[platform];
}

export function capabilityFor(platform: Platform, suffix: string): string {
  return `${dataxPlatform(platform)}.${suffix}`;
}

export function profileCapability(platform: Platform): string {
  return capabilityFor(platform, "users.get");
}

export function postsCapability(platform: Platform): string {
  return platform === "xiaohongshu" ? capabilityFor(platform, "users.notes.list") : capabilityFor(platform, "users.videos.list");
}

export function transcriptCapability(platform: Platform): string | null {
  switch (platform) {
    case "xiaohongshu":
      return "xiaohongshu.videos.transcript.get";
    case "douyin":
      return "douyin.videos.transcript.get";
    case "bilibili":
      return "bilibili.videos.transcript.get";
    case "kuaishou":
      return "kuaishou.videos.transcript.get";
    case "youtube":
      return "youtube.videos.transcript.get";
    case "channels":
      return "wechat_channels.videos.transcript.get";
    case "instagram":
      return "instagram.posts.transcript.get";
    case "x":
      return "x.posts.transcript.get";
    case "threads":
      return null;
  }
}

export function postDetailCapability(platform: Platform): string {
  return platform === "xiaohongshu"
    ? capabilityFor(platform, "notes.get")
    : capabilityFor(platform, "videos.get");
}

export function looksLikeProfileUrl(platform: Platform, value: string): boolean {
  const url = value.toLowerCase();
  switch (platform) {
    case "xiaohongshu":
      return url.includes("/user/profile/") || url.includes("/user/");
    case "douyin":
      return url.includes("/user/");
    case "bilibili":
      return url.includes("/space/") || url.includes("space.bilibili.com");
    case "kuaishou":
      return url.includes("/profile/");
    case "youtube":
      return url.includes("/@") || url.includes("/channel/") || url.includes("/c/");
    case "x":
      return /x\.com\/[a-z0-9_]{1,30}\/?$/i.test(url) || /twitter\.com\/[a-z0-9_]{1,30}\/?$/i.test(url);
    case "instagram":
      return /instagram\.com\/[a-z0-9_.]{1,40}\/?$/i.test(url);
    case "threads":
      return /threads\.(com|net)\/@[a-z0-9_.]{1,40}\/?$/i.test(url);
    case "channels":
      return false;
  }
}

export function firstHttpUrl(value: string): string {
  const match = value.match(/https?:\/\/[^\s，。；、"'<>）)]+/i);
  return match?.[0] ?? value.trim();
}

export function postUrl(platform: Platform, postId: string): string {
  switch (platform) {
    case "xiaohongshu":
      return `https://www.xiaohongshu.com/explore/${postId}`;
    case "douyin":
      return `https://www.douyin.com/video/${postId}`;
    case "bilibili":
      return `https://www.bilibili.com/video/${postId}`;
    case "kuaishou":
      return `https://www.kuaishou.com/short-video/${postId}`;
    default:
      return "";
  }
}

export function normalizeAuthor(platform: Platform, account: DataXAccount): PostAuthor {
  return {
    platform,
    authorId: account.id,
    name: account.name ?? account.username ?? account.id,
    handle: account.username ?? "",
    bio: account.bio ?? "",
    avatarUrl: account.avatar_url ?? "",
    followers: account.metrics?.followers ?? null,
    following: account.metrics?.following ?? null,
    postsCount: account.metrics?.posts ?? null,
    tier: followersTier(account.metrics?.followers ?? null),
    url: account.url ?? "",
    lastSyncedAt: new Date().toISOString(),
  };
}

export function normalizePost(
  platform: Platform,
  post: DataXPost,
  ownerType: "own" | "benchmark" = "benchmark",
): Omit<Post, "firstSeenAt" | "lastSeenAt"> {
  const text = post.text ?? "";
  const title = post.title?.trim() || text.split(/\r?\n/)[0]?.slice(0, 80) || post.id;
  const url = post.url || postUrl(platform, post.id);
  return {
    platform,
    postId: post.id,
    ownerType,
    authorId: post.author?.id ?? "",
    authorName: post.author?.name ?? post.author?.username ?? "",
    title,
    text,
    url,
    type: post.type ?? "video",
    publishedAt: post.published_at ?? null,
    duration: post.duration ?? null,
    coverUrl: post.cover_url ?? post.images?.[0] ?? "",
    hashtags: post.hashtags ?? [],
    metrics: {
      views: post.metrics?.views ?? null,
      likes: post.metrics?.likes ?? null,
      comments: post.metrics?.comments ?? null,
      favorites: post.metrics?.favorites ?? null,
      shares: post.metrics?.shares ?? null,
    },
  };
}

export function isKnownPlatform(value: string): value is Platform {
  return (PLATFORMS as readonly string[]).includes(value);
}
