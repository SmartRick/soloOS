import { z } from "zod";

export interface ConversationMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  images?: string[];
  createdAt: string;
}
export interface ConversationSummary { id: string; personaId: string; title: string; revision: number; createdAt: string; updatedAt: string }
export interface Conversation extends ConversationSummary { messages: ConversationMessage[] }

export const PLATFORMS = [
  "xiaohongshu",
  "douyin",
  "bilibili",
  "kuaishou",
  "channels",
  "youtube",
  "x",
  "instagram",
  "threads",
] as const;

export type Platform = (typeof PLATFORMS)[number];

export const platformSchema = z.enum(PLATFORMS);

export const PLATFORM_LABELS: Record<Platform, string> = {
  xiaohongshu: "小红书",
  douyin: "抖音",
  bilibili: "B站",
  kuaishou: "快手",
  channels: "视频号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
};

/** 我们内部的平台名 -> DataXAPI 的平台前缀 */
export const DATAX_PLATFORM: Record<Platform, string> = {
  xiaohongshu: "xiaohongshu",
  douyin: "douyin",
  bilibili: "bilibili",
  kuaishou: "kuaishou",
  channels: "wechat_channels",
  youtube: "youtube",
  x: "x",
  instagram: "instagram",
  threads: "threads",
};

export const keywordKindSchema = z.enum(["include", "exclude", "search"]);
export type KeywordKind = z.infer<typeof keywordKindSchema>;

export const personaKeywordSchema = z.object({
  keyword: z.string().trim().min(1).max(40),
  kind: keywordKindSchema.default("include"),
  weight: z.number().min(0).max(10).default(1),
});

export type PersonaKeyword = z.infer<typeof personaKeywordSchema>;

export const personaInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  vertical: z.string().trim().max(60).default(""),
  positioning: z.string().trim().max(300).default(""),
  audience: z.string().trim().max(300).default(""),
  goal: z.string().trim().max(300).default(""),
  motivation: z.string().trim().max(300).default(""),
  tone: z.string().trim().max(300).default(""),
  taboos: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  formats: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  targetFollowersMin: z.number().int().nonnegative().max(1_000_000_000).optional(),
  targetFollowersMax: z.number().int().nonnegative().max(1_000_000_000).optional(),
  cadence: z.string().trim().max(80).default(""),
  keywords: z.array(personaKeywordSchema).max(100).default([]),
});

export type PersonaInput = z.infer<typeof personaInputSchema>;

export const personaUpdateSchema = personaInputSchema.partial();
export type PersonaUpdate = z.infer<typeof personaUpdateSchema>;

export interface Persona extends PersonaInput {
  id: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}

export const ownAccountInputSchema = z.object({
  platform: platformSchema,
  accountKey: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/i, "账号标识只能包含字母、数字、_、-")
    .optional(),
  displayName: z.string().trim().max(80).default(""),
  uid: z.string().trim().max(120).default(""),
  chromePort: z.number().int().min(1024).max(65535).optional(),
  chromeProfile: z.string().trim().max(500).optional(),
  enabled: z.boolean().default(true),
});

export type OwnAccountInput = z.infer<typeof ownAccountInputSchema>;

export interface OwnAccount {
  id: string;
  personaId: string;
  platform: Platform;
  displayName: string;
  uid: string;
  chromePort: number | null;
  chromeProfile: string | null;
  avatarUrl: string;
  enabled: boolean;
  createdAt: string;
}

export const benchmarkInputSchema = z
  .object({
    platform: platformSchema.optional(),
    url: z.string().trim().max(2000).optional(),
    id: z.string().trim().max(200).optional(),
    name: z.string().trim().max(80).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    note: z.string().trim().max(500).default(""),
    sync: z.boolean().default(true),
  })
  .refine((value) => Boolean(value.url || value.id), {
    message: "url 和 id 至少填一个",
  });

export type BenchmarkInput = z.infer<typeof benchmarkInputSchema>;

export interface BenchmarkAccount {
  id: number;
  personaId: string;
  platform: Platform;
  authorId: string;
  name: string;
  url: string;
  followers: number | null;
  tier: string;
  tags: string[];
  note: string;
  active: boolean;
  lastProfileAt: string | null;
  lastPostsAt: string | null;
  createdAt: string;
}

export interface PostAuthor {
  platform: Platform;
  authorId: string;
  name: string;
  handle: string;
  bio: string;
  avatarUrl: string;
  followers: number | null;
  following: number | null;
  postsCount: number | null;
  tier: string;
  url: string;
  lastSyncedAt: string | null;
}

export interface PostMetrics {
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites: number | null;
  shares: number | null;
}

export interface Post {
  platform: Platform;
  postId: string;
  ownerType: "own" | "benchmark";
  authorId: string;
  authorName: string;
  title: string;
  text: string;
  url: string;
  type: string;
  publishedAt: string | null;
  duration: number | null;
  coverUrl: string;
  hashtags: string[];
  metrics: PostMetrics;
  firstSeenAt: string;
  lastSeenAt: string;
}

export const recommendationReasonSchema = z.object({
  code: z.string().min(1).max(60),
  label: z.string().min(1).max(300),
  weight: z.number().min(0).max(1),
  evidence: z.record(z.string(), z.unknown()).default({}),
});

export type RecommendationReason = z.infer<typeof recommendationReasonSchema>;

export interface Recommendation {
  id: number;
  personaId: string;
  day: string;
  platform: Platform;
  postId: string;
  score: number;
  reasons: RecommendationReason[];
  status: "new" | "seen" | "saved" | "ignored";
  createdAt: string;
}

export const LIBRARY_STATUSES = ["saved", "scripting", "used", "archived"] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];

export const libraryItemInputSchema = z.object({
  personaId: z.string().min(1),
  kind: z.enum(["inspiration", "topic"]).default("inspiration"),
  status: z.enum(["saved", "scripting", "used", "archived"]).default("saved"),
  title: z.string().trim().max(200).default(""),
  angle: z.string().trim().max(1000).default(""),
  body: z.string().max(200000).default(""),
  notes: z.string().max(200000).default(""),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  platform: platformSchema.optional(),
  postId: z.string().trim().max(200).optional(),
  folderId: z.number().int().positive().nullable().optional(),
});

export type LibraryItemInput = z.infer<typeof libraryItemInputSchema>;

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string | number | null;
}

export interface ContentAnalysis {
  id: number;
  platform: Platform;
  postId: string;
  version: string;
  model: string;
  transcript: string;
  srt: string;
  features: Record<string, unknown>;
  analysis: Record<string, unknown>;
  confidence: number | null;
  createdAt: string;
}

export interface LibraryFolder {
  id: number;
  personaId: string;
  name: string;
  color: string;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export const libraryFolderInputSchema = z.object({
  personaId: z.string().min(1),
  name: z.string().trim().min(1).max(40),
  color: z.string().trim().max(20).default(""),
});

export interface LibraryVersion {
  id: number;
  itemId: number;
  revision: number;
  title: string;
  angle: string;
  body: string;
  notes: string;
  status: LibraryStatus;
  tags: string[];
  folderId: number | null;
  source: string;
  createdAt: string;
}

export interface LibraryItem {
  id: number;
  personaId: string;
  kind: "inspiration" | "topic";
  status: LibraryStatus;
  title: string;
  angle: string;
  body: string;
  notes: string;
  tags: string[];
  platform: Platform | null;
  postId: string | null;
  episodeId: string | null;
  folderId: number | null;
  coverUrl: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export const LIBRARY_PROPOSAL_STATUSES = [
  "pending",
  "applied",
  "discarded",
] as const;
export type LibraryProposalStatus =
  (typeof LIBRARY_PROPOSAL_STATUSES)[number];

export interface LibraryProposalPatch {
  title?: string;
  angle?: string;
  body?: string;
  notes?: string;
  tags?: string[];
  status?: LibraryStatus;
  folderId?: number | null;
}

export interface LibraryProposal {
  id: number;
  personaId: string;
  itemId: number;
  baseRevision: number;
  patch: LibraryProposalPatch;
  summary: string;
  status: LibraryProposalStatus;
  createdAt: string;
  appliedAt: string | null;
}

export const libraryProposalInputSchema = z.object({
  baseRevision: z.number().int().nonnegative().optional(),
  summary: z.string().trim().max(500).default(""),
  patch: z.object({
    title: z.string().max(200).optional(),
    angle: z.string().max(1000).optional(),
    body: z.string().max(200000).optional(),
    notes: z.string().max(200000).optional(),
    tags: z.array(z.string().max(40)).max(30).optional(),
    status: z.enum(LIBRARY_STATUSES).optional(),
    folderId: z.number().int().positive().nullable().optional(),
  }),
});

export type LibraryProposalInput = z.infer<typeof libraryProposalInputSchema>;

export interface ApiErrorBody {
  error: string;
  message?: string;
  details?: unknown;
}

export interface PageResult<T> {
  items: T[];
  nextCursor: string | null;
}

export function engagementOf(metrics: PostMetrics): number {
  return (
    (metrics.likes ?? 0) +
    2 * (metrics.comments ?? 0) +
    2 * (metrics.favorites ?? 0) +
    3 * (metrics.shares ?? 0)
  );
}

export function followersTier(followers: number | null | undefined): string {
  if (followers == null) return "unknown";
  if (followers < 1_000) return "nano";
  if (followers < 10_000) return "micro";
  if (followers < 100_000) return "mid";
  if (followers < 1_000_000) return "macro";
  return "mega";
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  }
  return sorted[mid] ?? 0;
}

export * from "./metrics.js";
