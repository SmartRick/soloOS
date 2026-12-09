import { z } from "zod";

export const AGENT_REFERENCE_TYPES = [
  "library",
  "account_work",
  "episode",
  "benchmark",
  "post",
  "insight",
] as const;

export type AgentReferenceType = (typeof AGENT_REFERENCE_TYPES)[number];

export const agentReferenceSchema = z.object({
  type: z.enum(AGENT_REFERENCE_TYPES),
  id: z.string().min(1).max(160),
  label: z.string().max(200).optional(),
  meta: z.string().max(200).optional(),
});

export type AgentReference = z.infer<typeof agentReferenceSchema>;

export const AGENT_CARD_LAYOUTS = [
  "auto",
  "single",
  "grid",
  "list",
  "compare",
  "row",
] as const;

export type AgentCardLayout = (typeof AGENT_CARD_LAYOUTS)[number];

const cardMetricsSchema = z.object({
  views: z.number().nullable().optional(),
  likes: z.number().nullable().optional(),
  comments: z.number().nullable().optional(),
  favorites: z.number().nullable().optional(),
  shares: z.number().nullable().optional(),
});

export const agentChoiceOptionSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(120),
  description: z.string().max(240).optional(),
  badge: z.string().max(40).optional(),
  recommended: z.boolean().optional(),
  value: z.string().max(400).optional(),
});

export type AgentChoiceOption = z.infer<typeof agentChoiceOptionSchema>;

export const agentChoiceCardSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal("choice"),
  question: z.string().min(1).max(300),
  hint: z.string().max(400).optional(),
  mode: z.enum(["single", "multi"]).default("single"),
  allowCustom: z.boolean().optional(),
  customPlaceholder: z.string().max(120).optional(),
  submitLabel: z.string().max(40).optional(),
  options: z.array(agentChoiceOptionSchema).min(1).max(12),
  answered: z
    .object({
      selectedIds: z.array(z.string().max(80)).max(12),
      selectedLabels: z.array(z.string().max(200)).max(12),
      customText: z.string().max(500).optional(),
      answeredAt: z.string().max(40),
    })
    .optional(),
});

export type AgentChoiceCard = z.infer<typeof agentChoiceCardSchema>;

export const agentCollectionCardItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("library"),
    id: z.number().int(),
    title: z.string().max(200),
    status: z.string().max(40),
    revision: z.number().int().optional(),
    folderName: z.string().max(80).optional(),
    angle: z.string().max(300).optional(),
    snippet: z.string().max(600).optional(),
    coverUrl: z.string().max(1000).optional(),
    episodeId: z.string().max(160).nullable().optional(),
    updatedAt: z.string().max(40).optional(),
    reason: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("benchmark"),
    id: z.number().int(),
    platform: z.string().max(40),
    name: z.string().max(120),
    followers: z.number().nullable().optional(),
    tier: z.string().max(40).optional(),
    postCount: z.number().int().optional(),
    avatarUrl: z.string().max(1000).optional(),
    url: z.string().max(1000).optional(),
    tags: z.array(z.string().max(40)).max(12).optional(),
    note: z.string().max(400).optional(),
    active: z.boolean().optional(),
    reason: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("post"),
    platform: z.string().max(40),
    postId: z.string().max(160),
    title: z.string().max(240),
    authorName: z.string().max(120).optional(),
    coverUrl: z.string().max(1000).optional(),
    url: z.string().max(1000).optional(),
    publishedAt: z.string().max(40).nullable().optional(),
    metrics: cardMetricsSchema.optional(),
    badge: z.string().max(40).optional(),
    reason: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("account_work"),
    platform: z.string().max(80),
    videoId: z.string().max(160),
    title: z.string().max(240),
    url: z.string().max(1000).optional(),
    publishedAt: z.string().max(40).nullable().optional(),
    metrics: cardMetricsSchema.optional(),
    reason: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("episode"),
    id: z.string().max(160),
    episode: z.number().int().nullable().optional(),
    name: z.string().max(200),
    schedule: z.string().max(60).nullable().optional(),
    totalViews: z.number().optional(),
    publishedCount: z.number().int().optional(),
    awaitingCount: z.number().int().optional(),
    totalPlatforms: z.number().int().optional(),
    tasks: z
      .array(
        z.object({
          platform: z.string().max(40),
          state: z.string().max(40),
          url: z.string().max(1000).nullable().optional(),
        }),
      )
      .max(20)
      .optional(),
    reason: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("persona"),
    id: z.string().max(120),
    name: z.string().max(80),
    vertical: z.string().max(80).optional(),
    positioning: z.string().max(320).optional(),
    audience: z.string().max(320).optional(),
    goal: z.string().max(320).optional(),
    tone: z.string().max(320).optional(),
    cadence: z.string().max(100).optional(),
    targetFollowersMin: z.number().nullable().optional(),
    targetFollowersMax: z.number().nullable().optional(),
    formats: z.array(z.string().max(40)).max(20).optional(),
    taboos: z.array(z.string().max(80)).max(20).optional(),
    keywords: z.array(z.string().max(40)).max(30).optional(),
    action: z.enum(["created", "updated", "preview"]).default("preview"),
  }),
  z.object({
    kind: z.literal("insight"),
    id: z.number().int(),
    insightKind: z.string().max(40),
    statement: z.string().max(800),
    confidence: z.number().nullable().optional(),
    source: z.string().max(80).optional(),
    createdAt: z.string().max(40).optional(),
  }),
  z.object({
    kind: z.literal("proposal"),
    id: z.number().int(),
    itemId: z.number().int(),
    title: z.string().max(200),
    summary: z.string().max(400),
    status: z.string().max(40),
    baseRevision: z.number().int().optional(),
  }),
]);

export type AgentCollectionCardItem = z.infer<
  typeof agentCollectionCardItemSchema
>;

export const agentCollectionCardSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal("collection"),
  title: z.string().max(120).optional(),
  subtitle: z.string().max(240).optional(),
  layout: z.enum(AGENT_CARD_LAYOUTS).default("auto"),
  items: z.array(agentCollectionCardItemSchema).min(1).max(24),
});

export type AgentCollectionCard = z.infer<typeof agentCollectionCardSchema>;

export const agentLinkAnalysisCardSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal("link_analysis"),
  platform: z.string().max(40),
  postId: z.string().max(160).optional(),
  url: z.string().max(1000),
  title: z.string().max(240),
  authorName: z.string().max(120),
  authorFollowers: z.number().nullable().optional(),
  coverUrl: z.string().max(1000).optional(),
  publishedAt: z.string().max(40).nullable().optional(),
  metrics: cardMetricsSchema.optional(),
  hook: z.string().max(500).optional(),
  whyViral: z.array(z.string().max(240)).max(8).default([]),
  structure: z.array(z.string().max(240)).max(10).optional(),
  takeaways: z.array(z.string().max(240)).max(8).default([]),
  comparison: z
    .object({
      ownSampleCount: z.number().int().nonnegative(),
      ownAvgViews: z.number().nullable().optional(),
      ownTopTitle: z.string().max(200).optional(),
      summary: z.string().max(500),
    })
    .optional(),
  hasTranscript: z.boolean().optional(),
  inLibraryItemId: z.number().int().nullable().optional(),
});

export type AgentLinkAnalysisCard = z.infer<typeof agentLinkAnalysisCardSchema>;

export const agentCardSchema = z.discriminatedUnion("type", [
  agentChoiceCardSchema,
  agentCollectionCardSchema,
  agentLinkAnalysisCardSchema,
]);

export type AgentCard = z.infer<typeof agentCardSchema>;

export const agentMessagePartSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("thinking"),
    text: z.string().max(100_000),
    done: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("tool"),
    callId: z.string().max(120),
    name: z.string().max(80),
    phase: z.enum(["start", "end"]),
    isError: z.boolean().optional(),
    argsSummary: z.string().max(300).optional(),
  }),
  z.object({
    type: z.literal("text"),
    text: z.string().max(100_000),
  }),
  z.object({
    type: z.literal("card"),
    card: agentCardSchema,
  }),
]);

export type AgentMessagePart = z.infer<typeof agentMessagePartSchema>;

export interface AgentRunSnapshot {
  runId: string;
  conversationId: string;
  personaId: string;
  assistantMessageId: string;
  status: "running" | "done" | "error" | "cancelled";
  text: string;
  parts: AgentMessagePart[];
  cards: AgentCard[];
  error?: string;
  startedAt: string;
  updatedAt: string;
  revision: number;
}

export interface ConversationMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  images?: string[];
  references?: AgentReference[];
  cards?: AgentCard[];
  parts?: AgentMessagePart[];
  status?: "running" | "done" | "error" | "cancelled";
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

/** 发布中控平台 ID（与麦田发布助手 PLATFORMS 对齐） */
export const PUBLISH_PLATFORMS = [
  "bilibili",
  "douyin",
  "xhs",
  "channels",
  "kuaishou",
  "zhihu",
  "wechat",
  "youtube",
  "x",
  "instagram",
  "threads",
] as const;

export type PublishPlatform = (typeof PUBLISH_PLATFORMS)[number];

export const publishPlatformSchema = z.enum(PUBLISH_PLATFORMS);

export const PUBLISH_PLATFORM_LABELS: Record<PublishPlatform, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
  channels: "视频号",
  kuaishou: "快手",
  zhihu: "知乎",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
};

export function toPublishPlatform(platform: string): PublishPlatform | null {
  const normalized = platform.trim().toLowerCase();
  if (normalized === "xiaohongshu") return "xhs";
  return (PUBLISH_PLATFORMS as readonly string[]).includes(normalized)
    ? (normalized as PublishPlatform)
    : null;
}

export function toWorkspacePlatform(platform: string): Platform | null {
  const normalized = platform.trim().toLowerCase();
  if (normalized === "xhs") return "xiaohongshu";
  return (PLATFORMS as readonly string[]).includes(normalized)
    ? (normalized as Platform)
    : null;
}

export function beijingDay(date: Date | number = Date.now()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
  }).format(typeof date === "number" ? new Date(date) : date);
}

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
  targetFollowersMin: z
    .number()
    .int()
    .nonnegative()
    .max(1_000_000_000)
    .nullable()
    .optional(),
  targetFollowersMax: z
    .number()
    .int()
    .nonnegative()
    .max(1_000_000_000)
    .nullable()
    .optional(),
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
  targetPlatforms: z.array(publishPlatformSchema).max(12).default([]),
  platform: platformSchema.optional(),
  postId: z.string().trim().max(200).optional(),
  coverUrl: z.string().trim().max(4000).optional(),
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
  targetPlatforms: PublishPlatform[];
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
