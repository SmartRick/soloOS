import type {
  AgentReference,
  AgentReferenceType,
  AgentRunSnapshot,
  BenchmarkAccount,
  Conversation,
  LibraryFolder,
  ContentAnalysis,
  LibraryItem,
  LibraryProposal,
  LibraryProposalStatus,
  LibraryVersion,
  OwnAccount,
  Persona,
  PersonaInput,
  Platform,
  Post,
  PostAuthor,
  PublishPlatform,
  Recommendation,
} from "@maitian/shared";

// VITE_API_BASE configures the dev proxy; requests keep the browser's same origin.
const BASE = "";
export const PERSONAS_INVALIDATED = "maitian:personas-invalidated";

export interface ApiErrorBody {
  error?: string;
  message?: string;
  details?: unknown;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    let body: ApiErrorBody | undefined;
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      body = undefined;
    }
    if (
      response.status === 404 &&
      /^\/api\/personas\//.test(path) &&
      /persona not found/i.test(body?.message ?? "")
    ) {
      const personaId = decodeURIComponent(path.split("/")[3] ?? "");
      window.dispatchEvent(
        new CustomEvent(PERSONAS_INVALIDATED, { detail: { personaId } }),
      );
      throw new ApiError("正在更新画像，请稍候。", response.status, body);
    }
    throw new ApiError(
      body?.message ?? body?.error ?? response.statusText,
      response.status,
      body,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export interface BenchmarkWithAuthor extends BenchmarkAccount {
  authorFollowers: number | null;
  authorTier: string;
  authorAvatar: string;
  postCount: number;
}

export interface TrendPoint {
  day: string;
  value: number;
}

export interface BenchmarkTrend {
  followers: Array<{ day: string; followers: number | null; postsCount: number | null }>;
  engagement: TrendPoint[];
  posts: Array<{
    platform: Platform;
    postId: string;
    title: string;
    series: Array<{
      day: string;
      views: number | null;
      likes: number | null;
      comments: number | null;
      favorites: number | null;
      shares: number | null;
    }>;
  }>;
}

export interface DataXCall {
  id: number;
  requestId: string;
  capability: string;
  method: string;
  path: string;
  params: Record<string, unknown>;
  status: "running" | "ok" | "error";
  code: string;
  httpStatus: number | null;
  amountUsd: number;
  balanceAfter: number | null;
  response: unknown;
  responsePath: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface MediaAsset {
  id: number;
  platform: string;
  postId: string;
  kind: string;
  sourceUrl: string;
  path: string;
  mime: string;
  bytes: number;
  sha256: string;
  downloadedAt: string;
  expiresAt: string | null;
}

export interface Health {
  demo: boolean;
  ok: boolean;
  dataxConfigured: boolean;
  agentConfigured: boolean;
  personas: number;
  dataDir: string;
  mcp?: {
    url: string;
    tokenRequired: boolean;
  };
  time: string;
}

export interface AgentRunItem {
  id: string;
  personaId: string | null;
  goal: string;
  messages: unknown[];
  toolCalls: unknown[];
  result: string;
  status: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface AttachmentRecord {
  id: string;
  personaId: string;
  conversationId: string;
  name: string;
  mime: string;
  bytes: number;
  sha256: string;
  createdAt: string;
  url: string;
}

export interface PublishEpisodeMediaItem {
  name: string;
  rel: string;
  kind: "video" | "subtitle" | "cover";
  slot: string;
  platform?: string;
  bytes: number;
  updatedAt: string;
  mode?: "copy" | "hardlink" | "symlink" | "reference";
  sourcePath?: string;
}

export interface PublishAiCopyTitleOption {
  text: string;
  angle: string;
  reason: string;
}

export interface PublishAiCopyResult {
  model: string;
  platform: string;
  platformLabel: string;
  style: string;
  usedCover: boolean;
  titles: PublishAiCopyTitleOption[];
  body: string;
  tags: string[];
}

export interface PublishAutostartStatus {
  supported: boolean;
  platform: string;
  installed: boolean;
  state: string;
  scriptPath: string;
  command: string;
  detail: string;
  ok?: boolean;
  output?: string;
}

export interface RuntimeConfigView {
  demo: boolean;
  datax: {
    apiKeyConfigured: boolean;
    apiKeyMasked: string;
    apiKeySource: "override" | "env" | "none";
    baseUrl: string;
    dailyBudgetUsd: number;
    minIntervalMs: number;
    timeoutMs: number;
  };
  agent: {
    configured: boolean;
    provider: string;
    model: string;
    baseUrl: string;
    apiFormat: string;
    apiKeyConfigured: boolean;
    apiKeyMasked: string;
    apiKeySource: "override" | "env" | "none";
  };
  mcp: {
    url: string;
    tokenRequired: boolean;
    tokenMasked: string;
    tokenSource: "override" | "env" | "none";
  };
  attachments: {
    maxTotalMb: number;
    maxConversationMb: number;
    maxFileMb: number;
  };
}

export interface BenchmarkAddResult {
  benchmark: BenchmarkWithAuthor;
  synced: boolean;
  syncError?: string;
}

export interface BenchmarkSyncResult {
  benchmark: BenchmarkWithAuthor;
  posts: number;
  followers: number | null;
  baselineEngagement: number;
  tier: string;
}

export interface ContentRewriteDraft {
  id: string;
  version: number;
  mode: "generate" | "refine";
  style: string;
  targetPlatform: string;
  instruction: string;
  title: string;
  hook: string;
  body: string;
  tags: string[];
  changeNotes: string[];
  model: string;
  createdAt: string;
}

export interface BatchAnalyzeResult {
  total: number;
  queued: number;
  completedNow: number;
  skipped: number;
  jobIds: string[];
}

export interface PublishReadinessItem {
  id: string;
  level: "error" | "warn" | "ok";
  label: string;
  detail: string;
  section: "media" | "copy" | "platforms" | "system";
  platform?: string;
}

export interface PublishEpisodeReadiness {
  ready: boolean;
  errorCount: number;
  warnCount: number;
  pluginInstalled: boolean;
  builtinPluginAvailable: boolean;
  hasDir: boolean;
  hasVideo: boolean;
  hasCover: boolean;
  activePlatformCount: number;
  items: PublishReadinessItem[];
}

export interface RecommendationWithPost extends Recommendation {
  post: Post | null;
  analysisStatus?: "done" | "running" | "failed" | "none";
  analysisMode?: string;
}

export interface ContentDetailData {
  post: Post;
  author: PostAuthor | null;
  analysis: ContentAnalysis | null;
  rewrites?: ContentRewriteDraft[];
  galleryUrls?: string[];
  libraryItem: LibraryItem | null;
  media: MediaAsset[];
  history: Array<{
    collectedAt: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
  }>;
  snapshots: Array<{
    day: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
  }>;
}
export interface BenchmarkDetailData {
  benchmark: BenchmarkWithAuthor;
  posts: Post[];
  trend: BenchmarkTrend;
  stats: {
    totalPosts: number;
    totalLikes: number;
    baseline: number;
    outliers: number;
  };
}

export interface DiscoverResult {
  collected: number;
  recommendations: number;
  day: string;
  sources: string[];
  analyzed?: BatchAnalyzeResult;
}

export interface Job {
  id: string;
  type: string;
  personaId: string | null;
  payload: Record<string, unknown>;
  status: "pending" | "running" | "done" | "failed" | "cancelled";
  attempts: number;
  lastError: string;
  result: unknown;
  runAfter: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface PersonaSchedule {
  personaId: string;
  enabled: boolean;
  intelTime: string;
  reviewTime: string;
  timezone: string;
  platforms: Platform[];
  lastIntelDay: string | null;
  lastReviewDay: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewSnapshot {
  id: number;
  personaId: string;
  day: string;
  kind: string;
  summary: string;
  metrics: Record<string, unknown>;
  createdAt: string;
}

export interface LegacyPublishCopy {
  title: string;
  body: string;
  tags: string[];
  covers: string[];
}

export interface LegacyPublishTask {
  platform: string;
  name: string;
  state: string;
  stateCn: string;
  detail: string;
  url: string;
  updatedAt: string;
  m: {
    day: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
    extra: Record<string, unknown>;
  } | null;
  publishedAt: string;
  publishedTitle: string;
  copy?: LegacyPublishCopy;
  shot?: boolean;
}

export interface LegacyPublishReview {
  age: number;
  partial: boolean;
  views: number;
  ints: number;
  rows: Array<{ p: string; views: number; inter: number }>;
  prev: {
    nick: string;
    views: number;
    rows: Array<{ p: string; views: number }>;
  } | null;
  fans: number;
}

export interface LegacyPublishEpisode {
  id: string;
  episode: number | null;
  name: string;
  short: string;
  nick: string;
  schedule: string | null;
  publishAt: string;
  createdAt: string;
  dir: string;
  covers: string[];
  coverVer: string;
  durationSec: number;
  tasks: LegacyPublishTask[];
  views: number;
  inter: number;
  platforms: string[];
}

export interface LegacyPublishEpisodeDetail extends LegacyPublishEpisode {
  logs: Array<{
    id: number;
    ts: string;
    episodeId: string;
    platform: string;
    action: string;
    result: string;
  }>;
  metrics: Array<{
    day: string;
    episodeId: string;
    platform: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
  }>;
  samples: Array<{
    ts: string;
    episodeId: string;
    platform: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
  }>;
  reviews: LegacyPublishReview[];
  snapshotAt: string | null;
  files: string[];
}

export interface LibraryPublishEpisodeRef {
  id: string;
  episode: number | null;
  name: string;
  dir: string;
  schedule: string | null;
  createdAt: string;
  libraryItemId: number | null;
}

export interface LibraryPublishTaskRef {
  episodeId: string;
  platform: string;
  state: string;
  detail: string;
  url: string | null;
  updatedAt: string;
  publishedAt: string | null;
  publishedTitle: string | null;
}

export interface LibraryPublishPackageResponse {
  id: string;
  slug: string;
  schedule: string | null;
  platforms: PublishPlatform[];
  markdown: string;
  publishJson: Record<string, unknown>;
  warnings: string[];
  dirName?: string;
  suggestedDir?: string;
  rootPathConfigured?: boolean;
  existingEpisode?: {
    episode: LibraryPublishEpisodeRef;
    tasks: LibraryPublishTaskRef[];
  } | null;
  existed?: boolean;
  updated?: boolean;
  filesWritten?: boolean;
  dir?: string;
  episode?: LibraryPublishEpisodeRef;
  tasks?: LibraryPublishTaskRef[];
  item?: LibraryItem | null;
}

export interface PublishReviewTextResponse {
  age?: number;
  views?: number;
  text: string;
  [key: string]: unknown;
}

export interface InsightItem {
  id: number;
  personaId: string;
  kind: string;
  statement: string;
  evidence: Record<string, unknown>;
  confidence: number | null;
  source: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface LegacyPublishWidgetGuide {
  enabled: boolean;
  code: string;
  html: string;
}

export type PublishScheduleRule =
  | { mode: "interval"; minutes: number }
  | { mode: "daily"; times: string[] };

export interface PublishSchedules {
  daemon: PublishScheduleRule;
}

export interface PublishValidateResult {
  mode: "plugin" | "offline";
  ok: boolean;
  errors: string[];
  warnings: string[];
  text: string;
  pluginInstalled: boolean;
  hasDir: boolean;
}

export interface StandalonePublishPackageResponse {
  id: string;
  slug: string;
  schedule: string | null;
  platforms: PublishPlatform[];
  markdown: string;
  publishJson: Record<string, unknown>;
  warnings: string[];
  dirName?: string;
  suggestedDir?: string;
  rootPathConfigured?: boolean;
  rootPathExists?: boolean;
  filesWritten?: boolean;
  dir?: string;
  episode?: LibraryPublishEpisodeRef;
  tasks?: LibraryPublishTaskRef[];
}

export interface PublishArchiveNotesView {
  source: "snapshot" | "project" | "record";
  defaults: {
    series: string;
    episode: number | null;
    notes: string;
  };
  series: string;
  episode: number | null;
  notes: string;
  platforms: Array<{
    id: string;
    name: string;
    original: { title: string; body: string; tags: string };
    edits: { title?: string; body?: string; tags?: string };
  }>;
  revision: string;
}

export interface LegacyPublishSystem {
  health: LegacyPublishBoard["health"];
  episodes: LegacyPublishEpisode[];
  feed: LegacyPublishBoard["feed"];
  actions: Array<{
    type?: string;
    label?: string;
    done?: boolean;
    ok?: boolean | null;
    tail?: string;
    startedAt?: string;
    endedAt?: string;
  }>;
  integrations: {
    schedules?: PublishSchedules;
    feishu: {
      webhook: string;
      login: boolean;
      lastTest: { ok?: boolean; error?: string; ts?: string } | null;
    };
  };
  bilibiliAccounts: Array<{
    id: string;
    name: string;
    uid: string;
    enabled: boolean;
  }>;
  now: string;
}

export interface LegacyPublishTraffic {
  episodes: LegacyPublishEpisode[];
  followers: Array<{
    day: string;
    platform: string;
    total: number | null;
    gain: number | null;
    loss: number | null;
    source: string;
  }>;
  samples: Array<{
    ts: string;
    episode_id: string;
    platform: string;
    views: number | null;
  }>;
  platforms: string[];
  accountTraffic: LegacyPublishAccountTraffic | null;
  accountError: string;
  now: string;
}

export interface LegacyPublishAccountVideo {
  platform: string;
  id: string;
  title: string;
  url: string;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites: number | null;
  shares: number | null;
  collectedAt: string;
}

export interface LegacyPublishAccountTraffic {
  accounts: Array<{
    id: string;
    platform: string;
    name: string;
    accountId?: string;
  }>;
  videos: LegacyPublishAccountVideo[];
  statuses: Array<{
    id: string;
    syncedAt: string | null;
    count: number;
    error: string;
  }>;
  history: Array<{
    day: string;
    platform: string;
    views: number | null;
    videos: number | null;
  }>;
  direct: boolean;
}

export interface LegacyPublishBoard {
  name: string;
  learn: string;
  driver: string;
  episodes: LegacyPublishEpisode[];
  actions: Array<{ type: string; done?: boolean; startedAt?: string }>;
  metrics: Array<{
    day: string;
    episode_id: string;
    platform: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
  }>;
  followers: Array<{
    day: string;
    platform: string;
    total: number | null;
    gain: number | null;
    loss: number | null;
    source: string;
  }>;
  samples: Array<{
    ts: string;
    episode_id: string;
    platform: string;
    views: number | null;
  }>;
  feed: Array<{
    ts: string;
    episode: number | "";
    nick: string;
    platform: string;
    action: string;
    result: string;
  }>;
  health: {
    webOnly: boolean;
    nas: boolean;
    rootPath: string;
    resolvedRootPath?: string;
    plugin: {
      installed: boolean;
      source: "store" | "local" | null;
      dir?: string | null;
      version: string | null;
      storeUrl: string;
      builtinDir?: string | null;
      builtinVersion?: string | null;
    };
    driver: string;
    chrome: boolean;
    metricsDay: string;
    doctorDay: string;
    onboarding?: {
      intent: "monitor" | "publish";
      platforms: string[];
      completed?: boolean;
    } | null;
    platforms: Array<{
      id: string;
      name: string;
      state: string;
      reason: string;
      day: string;
      disabled: boolean;
    }>;
  };
  now: string;
}

export interface AgentReferenceCandidate {
  type: AgentReferenceType;
  id: string;
  label: string;
  description: string;
  meta: string;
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

export const api = {
  health: () => request<Health>("/api/health"),

  personas: (includeArchived = false) =>
    request<{ items: Persona[] }>(
      `/api/personas${includeArchived ? "?includeArchived=1" : ""}`,
    ),
  createPersona: (input: PersonaInput) =>
    request<Persona>("/api/personas", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updatePersona: (id: string, patch: Partial<PersonaInput>) =>
    request<Persona>(`/api/personas/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  archivePersona: (id: string) =>
    request<void>(`/api/personas/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  restorePersona: (id: string) =>
    request<Persona>(`/api/personas/${encodeURIComponent(id)}/restore`, {
      method: "POST",
    }),

  accounts: (personaId: string) =>
    request<{ items: OwnAccount[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/accounts`,
    ),
  addAccount: (personaId: string, input: Record<string, unknown>) =>
    request<OwnAccount>(
      `/api/personas/${encodeURIComponent(personaId)}/accounts`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  removeAccount: (id: string) =>
    request<void>(`/api/accounts/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  updateAccount: (
    personaId: string,
    id: string,
    patch: Record<string, unknown>,
  ) =>
    request<OwnAccount>(`/api/accounts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ personaId, ...patch }),
    }),

  benchmarks: (personaId: string) =>
    request<{ items: BenchmarkWithAuthor[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/benchmarks`,
    ),
  addBenchmark: (personaId: string, input: Record<string, unknown>) =>
    request<BenchmarkAddResult>(
      `/api/personas/${encodeURIComponent(personaId)}/benchmarks`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  syncBenchmark: (id: number) =>
    request<BenchmarkSyncResult>(`/api/benchmarks/${id}/sync`, {
      method: "POST",
    }),
  removeBenchmark: (id: number) =>
    request<void>(`/api/benchmarks/${id}`, { method: "DELETE" }),
  benchmarkDetail: (personaId: string, id: number) =>
    request<BenchmarkDetailData>(
      `/api/personas/${encodeURIComponent(personaId)}/benchmarks/${id}`,
    ),
  updateBenchmark: (
    personaId: string,
    id: number,
    patch: Record<string, unknown>,
  ) =>
    request<BenchmarkWithAuthor>(
      `/api/personas/${encodeURIComponent(personaId)}/benchmarks/${id}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),
  content: (
    personaId: string,
    platform: Platform,
    postId: string,
    signal?: AbortSignal,
  ) =>
    request<ContentDetailData>(
      `/api/personas/${encodeURIComponent(personaId)}/content/${platform}/${encodeURIComponent(postId)}`,
      { signal },
    ),
  refreshBenchmarks: (personaId: string) =>
    request<{ results: Array<{ id: number; ok: boolean; error?: string }> }>(
      `/api/personas/${encodeURIComponent(personaId)}/benchmarks/refresh`,
      { method: "POST" },
    ),

  posts: (
    personaId: string,
    params?: { platform?: Platform; limit?: number },
  ) => {
    const search = new URLSearchParams();
    if (params?.platform) search.set("platform", params.platform);
    if (params?.limit) search.set("limit", String(params.limit));
    return request<{ items: Post[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/posts?${search.toString()}`,
    );
  },

  recommendations: (personaId: string, day?: string) => {
    const search = new URLSearchParams();
    if (day) search.set("day", day);
    return request<{
      items: RecommendationWithPost[];
      days: string[];
      day: string;
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/recommendations?${search.toString()}`,
    );
  },
  discover: (personaId: string, platforms?: Platform[], autoAnalyze = true) =>
    request<DiscoverResult>(
      `/api/personas/${encodeURIComponent(personaId)}/discover`,
      {
        method: "POST",
        body: JSON.stringify({ platforms, autoAnalyze }),
      },
    ),
  analyzeRecommendationsBatch: (
    personaId: string,
    input: { ids?: number[]; day?: string; force?: boolean } = {},
  ) =>
    request<BatchAnalyzeResult>(
      `/api/personas/${encodeURIComponent(personaId)}/recommendations/analyze-batch`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  setRecommendationStatus: (
    id: number,
    status: "new" | "seen" | "saved" | "ignored",
  ) =>
    request<RecommendationWithPost>(`/api/recommendations/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  calls: (params?: {
    capability?: string;
    status?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }) => {
    const search = new URLSearchParams();
    if (params?.capability) search.set("capability", params.capability);
    if (params?.status) search.set("status", params.status);
    if (params?.q) search.set("q", params.q);
    if (params?.limit) search.set("limit", String(params.limit));
    if (params?.offset) search.set("offset", String(params.offset));
    return request<{ items: DataXCall[] }>(
      `/api/archive/calls?${search.toString()}`,
    );
  },
  deleteCall: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/archive/calls/${id}`, {
      method: "DELETE",
    }),
  cleanupCalls: (olderThanDays = 30) =>
    request<{ removed: number; filesRemoved: number; cutoff: string }>(
      "/api/archive/cleanup",
      { method: "POST", body: JSON.stringify({ olderThanDays }) },
    ),
  media: (limit = 50, offset = 0) =>
    request<{ items: MediaAsset[] }>(
      `/api/archive/media?limit=${limit}&offset=${offset}`,
    ),
  deleteMedia: (id: number) =>
    request<{ deleted: boolean; id: number; bytes: number }>(
      `/api/archive/media/${id}`,
      { method: "DELETE" },
    ),
  archiveMedia: (
    platform: Platform,
    postId: string,
    kind?: "video" | "image",
  ) =>
    request<MediaAsset>("/api/media/archive", {
      method: "POST",
      body: JSON.stringify({ platform, postId, kind }),
    }),
  spend: (day?: string) =>
    request<{
      totalUsd: number;
      byCapability: Array<{ capability: string; calls: number; usd: number }>;
    }>(
      `/api/archive/spend${day ? `?day=${encodeURIComponent(day)}` : ""}`,
    ),

  library: (personaId: string, params?: { status?: string; kind?: string }) => {
    const search = new URLSearchParams();
    if (params?.status) search.set("status", params.status);
    if (params?.kind) search.set("kind", params.kind);
    return request<{ items: LibraryItem[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/library?${search.toString()}`,
    );
  },
  saveLibrary: (input: Record<string, unknown>) =>
    request<LibraryItem>("/api/library", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateLibrary: (
    personaId: string,
    id: number,
    patch: Record<string, unknown>,
  ) =>
    request<LibraryItem>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${id}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),
  libraryItem: (personaId: string, id: number) =>
    request<LibraryItem>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${id}`,
    ),
  deleteLibraryItem: (personaId: string, id: number) =>
    request<void>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${id}`,
      { method: "DELETE" },
    ),
  libraryPublishStatus: (personaId: string, id: number) =>
    request<{
      linked: boolean;
      episode: LibraryPublishEpisodeRef | null;
      tasks: LibraryPublishTaskRef[];
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${id}/publish-status`,
    ),
  libraryPublishPackage: (
    personaId: string,
    id: number,
    input: {
      mode: "preview" | "create";
      forceUpdate?: boolean;
      platforms?: PublishPlatform[];
      episode?: number | null;
      series?: string;
      schedule?: string | null;
      dirName?: string;
      writeFiles?: boolean;
    },
  ) =>
    request<LibraryPublishPackageResponse>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${id}/publish-package`,
      { method: "POST", body: JSON.stringify(input) },
    ),
  insights: (personaId: string, params?: { q?: string; limit?: number }) => {
    const search = new URLSearchParams();
    if (params?.q) search.set("q", params.q);
    if (params?.limit) search.set("limit", String(params.limit));
    return request<{ items: InsightItem[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/insights?${search.toString()}`,
    );
  },
  createInsight: (input: {
    personaId: string;
    kind?: string;
    statement: string;
    evidence?: Record<string, unknown>;
    confidence?: number;
    source?: string;
  }) =>
    request<InsightItem>("/api/insights", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateInsight: (
    personaId: string,
    id: number,
    patch: {
      kind?: string;
      statement?: string;
      confidence?: number | null;
      evidence?: Record<string, unknown>;
    },
  ) =>
    request<InsightItem>(
      `/api/personas/${encodeURIComponent(personaId)}/insights/${id}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),
  deleteInsight: (personaId: string, id: number) =>
    request<void>(
      `/api/personas/${encodeURIComponent(personaId)}/insights/${id}`,
      { method: "DELETE" },
    ),
  agentRuns: (personaId: string, limit = 50) =>
    request<{ items: AgentRunItem[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/runs?limit=${limit}`,
    ),
  libraryVersions: (personaId: string, id: number) =>
    request<{ items: LibraryVersion[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${id}/versions`,
    ),
  libraryProposals: (personaId: string, status?: LibraryProposalStatus) => {
    const search = new URLSearchParams();
    if (status) search.set("status", status);
    return request<{ items: LibraryProposal[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/library-proposals?${search.toString()}`,
    );
  },
  libraryItemProposals: (
    personaId: string,
    itemId: number,
    status?: LibraryProposalStatus,
  ) => {
    const search = new URLSearchParams();
    if (status) search.set("status", status);
    return request<{ items: LibraryProposal[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${itemId}/proposals?${search.toString()}`,
    );
  },
  applyLibraryProposal: (
    personaId: string,
    proposalId: number,
    force = false,
  ) =>
    request<{
      proposal: LibraryProposal;
      item: LibraryItem;
      discardedOthers: number;
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/library-proposals/${proposalId}/apply`,
      { method: "POST", body: JSON.stringify({ force }) },
    ),
  discardLibraryProposal: (personaId: string, proposalId: number) =>
    request<{ proposal: LibraryProposal }>(
      `/api/personas/${encodeURIComponent(personaId)}/library-proposals/${proposalId}/discard`,
      { method: "POST" },
    ),
  restoreLibraryVersion: (
    personaId: string,
    id: number,
    versionId: number,
  ) =>
    request<LibraryItem>(
      `/api/personas/${encodeURIComponent(personaId)}/library/${id}/versions/${versionId}/restore`,
      { method: "POST" },
    ),
  folders: (personaId: string) =>
    request<{ items: LibraryFolder[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/library-folders`,
    ),
  createFolder: (personaId: string, name: string, color = "") =>
    request<LibraryFolder>(
      `/api/personas/${encodeURIComponent(personaId)}/library-folders`,
      {
        method: "POST",
        body: JSON.stringify({ personaId, name, color }),
      },
    ),
  updateFolder: (
    personaId: string,
    id: number,
    patch: { name?: string; color?: string },
  ) =>
    request<LibraryFolder>(
      `/api/personas/${encodeURIComponent(personaId)}/library-folders/${id}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),
  deleteFolder: (personaId: string, id: number) =>
    request<void>(
      `/api/personas/${encodeURIComponent(personaId)}/library-folders/${id}`,
      { method: "DELETE" },
    ),
  publishLegacyOverview: () =>
    request<{ episodes: LegacyPublishEpisode[]; now: string }>(
      "/api/publish/legacy/overview",
    ),
  publishLegacyBoard: () =>
    request<LegacyPublishBoard>("/api/publish/legacy/board"),
  publishLegacyTraffic: () =>
    request<LegacyPublishTraffic>("/api/publish/legacy/traffic"),
  publishLegacySystem: () =>
    request<LegacyPublishSystem>("/api/publish/legacy/system"),
  publishSyncEpisode: (id: string, platforms?: string[]) =>
    request<{
      changed: boolean;
      results: Record<string, unknown>;
      table: string;
    }>(`/api/publish/episodes/${encodeURIComponent(id)}/sync`, {
      method: "POST",
      body: JSON.stringify({ platforms }),
    }),
  publishCollectEpisodeMetrics: (id: string) =>
    request<{ total: number; lines: string[]; collected: number }>(
      `/api/publish/episodes/${encodeURIComponent(id)}/metrics`,
      { method: "POST" },
    ),
  publishValidateEpisode: (id: string) =>
    request<PublishValidateResult>(
      `/api/publish/episodes/${encodeURIComponent(id)}/validate`,
      { method: "POST" },
    ),
  publishCreatePackage: (input: {
    mode: "preview" | "create";
    title?: string;
    angle?: string;
    body?: string;
    notes?: string;
    tags?: string[];
    platforms?: PublishPlatform[];
    episode?: number | null;
    series?: string;
    schedule?: string | null;
    dirName?: string;
    writeFiles?: boolean;
  }) =>
    request<StandalonePublishPackageResponse>("/api/publish/packages", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  publishSubmit: (id: string, platform: string) =>
    request<{ state: string; detail: string; url: string | null }>(
      "/api/publish/submit",
      {
        method: "POST",
        body: JSON.stringify({ id, platform }),
      },
    ),
  publishPlan: (dir?: string) =>
    request<{ planned: string[]; name?: string | null }>(
      "/api/publish/plan",
      { method: "POST", body: JSON.stringify({ dir }) },
    ),
  publishAdopt: (dir: string) =>
    request<{ id: string; table: string }>(
      "/api/publish/adopt",
      { method: "POST", body: JSON.stringify({ dir }) },
    ),
  publishRun: (
    dir: string,
    options: { only?: string[] | null; force?: boolean; now?: boolean } = {},
  ) =>
    request<{ started: string[]; table: string }>(
      "/api/publish/run",
      {
        method: "POST",
        body: JSON.stringify({ dir, ...options }),
      },
    ),
  publishCollectAccountTraffic: (skip?: string[]) =>
    request<
      Array<{
        id: string;
        count?: number;
        matched?: number;
        error?: string;
      }>
    >(
      "/api/publish/account-traffic",
      { method: "POST", body: JSON.stringify({ skip }) },
    ),
  publishCollectMetrics: () =>
    request<{
      episodes: number;
      collected: number;
      total: number;
      lines: string[];
    }>("/api/publish/metrics", { method: "POST" }),
  publishCollectFollowers: (only?: string[], skip?: string[]) =>
    request<Record<string, unknown>>("/api/publish/followers", {
      method: "POST",
      body: JSON.stringify({ only, skip }),
    }),
  publishTestFeishu: (webhook?: string) =>
    request<{ ok: boolean; error?: string }>(
      "/api/publish/integrations/feishu/test",
      { method: "POST", body: JSON.stringify({ webhook }) },
    ),
  publishDoctor: (platforms?: string[]) =>
    request<Record<string, { ok: boolean; reason?: string }>>(
      "/api/publish/doctor",
      { method: "POST", body: JSON.stringify({ platforms }) },
    ),
  publishLogin: (platforms?: string[]) =>
    request<{ ok: boolean }>("/api/publish/login", {
      method: "POST",
      body: JSON.stringify({ platforms }),
    }),
  publishAccountLogin: (id: string) =>
    request<{ name: string }>("/api/publish/account-login", {
      method: "POST",
      body: JSON.stringify({ id }),
    }),
  publishOpenPluginStore: () =>
    request<{ url: string }>("/api/publish/plugin/open-store", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  publishUseBuiltinPlugin: () =>
    request<{
      ok: boolean;
      plugin: { source: "store" | "local" | null; dir?: string; version?: string | null };
      builtin: { dir: string; version: string | null; kind: "dist" | "src" };
      settings: Record<string, unknown>;
    }>("/api/publish/plugin/use-builtin", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  pickSystemPath: (
    input: {
      mode?: "directory" | "file";
      title?: string;
      initialPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    },
    signal?: AbortSignal,
  ) =>
    request<{ cancelled: boolean; path: string | null }>("/api/system/pick-path", {
      method: "POST",
      body: JSON.stringify(input),
      signal,
    }),
  cancelSystemPathPick: () =>
    request<{ cancelled: boolean }>("/api/system/pick-path/cancel", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  publishMatchAccountLinks: () =>
    request<{
      matched: number;
      items: Array<{
        episodeId: string;
        episodeName: string;
        platform: string;
        url: string;
        videoTitle: string;
        score: number;
        deltaHours: number | null;
      }>;
    }>("/api/publish/match-account-links", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  agentReferences: (
    personaId: string,
    params: { q?: string; type?: AgentReferenceType; limit?: number } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.type) query.set("type", params.type);
    if (params.limit) query.set("limit", String(params.limit));
    const qs = query.toString();
    return request<{
      items: AgentReferenceCandidate[];
      counts: Record<AgentReferenceType, number>;
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/agent/references${qs ? `?${qs}` : ""}`,
    );
  },
  runningConversations: (personaId: string) =>
    request<{ conversationIds: string[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/conversations/running`,
    ),
  startConversationRun: (
    personaId: string,
    conversationId: string,
    input: {
      content?: string;
      images?: string[];
      references?: AgentReference[];
      contentId?: number;
      regenerate?: boolean;
    },
  ) =>
    request<{ run: AgentRunSnapshot; conversation: Conversation }>(
      `/api/personas/${encodeURIComponent(personaId)}/conversations/${encodeURIComponent(conversationId)}/runs`,
      { method: "POST", body: JSON.stringify(input) },
    ),
  activeConversationRun: (personaId: string, conversationId: string) =>
    request<{ run: AgentRunSnapshot | null }>(
      `/api/personas/${encodeURIComponent(personaId)}/conversations/${encodeURIComponent(conversationId)}/runs/active`,
    ),
  cancelConversationRun: (personaId: string, conversationId: string) =>
    request<{ cancelled: boolean; run: AgentRunSnapshot | null }>(
      `/api/personas/${encodeURIComponent(personaId)}/conversations/${encodeURIComponent(conversationId)}/runs/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    ),
  answerConversationCard: (
    personaId: string,
    conversationId: string,
    cardId: string,
    input: {
      selectedIds: string[];
      selectedLabels: string[];
      customText?: string;
      answeredAt?: string;
    },
  ) =>
    request<Conversation>(
      `/api/personas/${encodeURIComponent(personaId)}/conversations/${encodeURIComponent(conversationId)}/cards/${encodeURIComponent(cardId)}/answer`,
      { method: "POST", body: JSON.stringify(input) },
    ),
  answerConversationCards: (
    personaId: string,
    conversationId: string,
    answers: Array<{
      cardId: string;
      selectedIds: string[];
      selectedLabels: string[];
      customText?: string;
      answeredAt?: string;
    }>,
  ) =>
    request<Conversation>(
      `/api/personas/${encodeURIComponent(personaId)}/conversations/${encodeURIComponent(conversationId)}/cards/answer`,
      { method: "POST", body: JSON.stringify({ answers }) },
    ),
  publishLegacyWidget: (base: string) =>
    request<LegacyPublishWidgetGuide>(
      `/api/publish/legacy/widget?base=${encodeURIComponent(base)}`,
    ),
  publishSettings: () =>
    request<{ settings: Record<string, unknown>; configured: boolean }>(
      "/api/publish/settings",
    ),
  updatePublishSettings: (patch: Record<string, unknown>) =>
    request<{ settings: Record<string, unknown> }>(
      "/api/publish/settings",
      { method: "PUT", body: JSON.stringify(patch) },
    ),
  publishSchedules: () => request<PublishSchedules>("/api/publish/schedules"),
  savePublishSchedules: (
    schedules: PublishSchedules,
    expectedSchedules?: PublishSchedules,
  ) =>
    request<PublishSchedules>("/api/publish/schedules", {
      method: "POST",
      body: JSON.stringify({ schedules, expectedSchedules }),
    }),
  publishArchiveNotes: (id: string) =>
    request<PublishArchiveNotesView>(
      `/api/publish/episodes/${encodeURIComponent(id)}/archive-notes`,
    ),
  savePublishArchiveNotes: (
    id: string,
    revision: string,
    changes: Record<string, unknown>,
  ) =>
    request<PublishArchiveNotesView>(
      `/api/publish/episodes/${encodeURIComponent(id)}/archive-notes`,
      {
        method: "POST",
        body: JSON.stringify({ revision, changes }),
      },
    ),
  updatePublishEpisode: (
    id: string,
    patch: {
      name?: string;
      episode?: number | null;
      schedule?: string | null;
      dir?: string;
      series?: string | null;
    },
  ) =>
    request<LibraryPublishEpisodeRef>(
      `/api/publish/episodes/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),
  publishEpisodeReadiness: (id: string) =>
    request<PublishEpisodeReadiness>(
      `/api/publish/episodes/${encodeURIComponent(id)}/readiness`,
    ),
  updatePublishEpisodeCopy: (
    id: string,
    input: {
      name?: string;
      schedule?: string | null;
      platforms?: Record<
        string,
        { title?: string; body?: string; tags?: string[]; skip?: boolean }
      >;
    },
  ) =>
    request<{
      episode: LegacyPublishEpisodeDetail;
      readiness: PublishEpisodeReadiness;
    }>(`/api/publish/episodes/${encodeURIComponent(id)}/copy`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  publishEpisodeMediaFileUrl: (id: string, rel: string, version?: string) => {
    const qs = new URLSearchParams({ rel });
    if (version) qs.set("v", version);
    return `${BASE}/api/publish/episodes/${encodeURIComponent(id)}/media/file?${qs.toString()}`;
  },
  publishEpisodeMedia: (id: string) =>
    request<{
      hasDir: boolean;
      dir: string;
      rootReady: boolean;
      items: PublishEpisodeMediaItem[];
    }>(`/api/publish/episodes/${encodeURIComponent(id)}/media`),
  linkPublishEpisodeMedia: (
    id: string,
    input: {
      path: string;
      kind: "video" | "video_ig" | "subtitle" | "cover";
      slot?: string;
      platform?: string;
    },
  ) =>
    request<{
      linked: string;
      mode: "hardlink" | "symlink" | "reference";
      sourcePath: string;
      dir: string;
      items: PublishEpisodeMediaItem[];
    }>(`/api/publish/episodes/${encodeURIComponent(id)}/media/link`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  generatePublishEpisodeAiCopy: (
    id: string,
    input: {
      platform?: string;
      topic?: string;
      currentTitle?: string;
      currentBody?: string;
      currentTags?: string[];
      style?: "balanced" | "hook" | "dry_goods" | "story" | "review" | "casual";
      personaId?: string;
      count?: number;
      excludeTitles?: string[];
    },
  ) =>
    request<PublishAiCopyResult>(
      `/api/publish/episodes/${encodeURIComponent(id)}/ai-copy`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  uploadPublishEpisodeMedia: (
    id: string,
    file: File,
    kind: "video" | "video_ig" | "subtitle" | "cover",
    slot = "4x3",
    onProgress?: (percent: number) => void,
    platform?: string,
  ) =>
    new Promise<{
      uploaded: string;
      dir: string;
      items: PublishEpisodeMediaItem[];
    }>((resolve, reject) => {
      const form = new FormData();
      form.append("file", file, file.name);
      const xhr = new XMLHttpRequest();
      const params: Record<string, string> = { kind, slot };
      if (platform) params.platform = platform;
      const qs = new URLSearchParams(params).toString();
      xhr.open(
        "POST",
        `${BASE}/api/publish/episodes/${encodeURIComponent(id)}/media?${qs}`,
      );
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onerror = () => reject(new Error("网络错误，素材上传失败"));
      xhr.onload = () => {
        let parsed: Record<string, any> | null = null;
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          parsed = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(
            parsed as {
              uploaded: string;
              dir: string;
              items: PublishEpisodeMediaItem[];
            },
          );
        } else {
          reject(
            new ApiError(
              parsed?.message || parsed?.error || `上传失败（HTTP ${xhr.status}）`,
              xhr.status,
              parsed,
            ),
          );
        }
      };
      xhr.send(form);
    }),
  deletePublishEpisodeMedia: (id: string, rel: string) =>
    request<{
      deleted: boolean;
      rel: string;
      items: PublishEpisodeMediaItem[];
    }>(
      `/api/publish/episodes/${encodeURIComponent(id)}/media?rel=${encodeURIComponent(rel)}`,
      { method: "DELETE" },
    ),
  deletePublishEpisode: (id: string) =>
    request<{ deleted: boolean; id: string }>(
      `/api/publish/episodes/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
  publishEpisodeReview: (id: string, days = 1) =>
    request<PublishReviewTextResponse>(
      `/api/publish/reviews/${encodeURIComponent(id)}?days=${encodeURIComponent(String(days))}`,
    ),
  sendPublishEpisodeReview: (id: string, days = 1, notify = true) =>
    request<PublishReviewTextResponse>(
      `/api/publish/reviews/${encodeURIComponent(id)}`,
      { method: "POST", body: JSON.stringify({ days, notify }) },
    ),
  publishWeeklyReview: () =>
    request<PublishReviewTextResponse>("/api/publish/reviews/weekly"),
  sendPublishWeeklyReview: (notify = true) =>
    request<PublishReviewTextResponse>("/api/publish/reviews/weekly", {
      method: "POST",
      body: JSON.stringify({ notify }),
    }),
  publishAutostart: () =>
    request<PublishAutostartStatus>("/api/publish/autostart"),
  setPublishAutostart: (enabled: boolean) =>
    request<PublishAutostartStatus>("/api/publish/autostart", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }),
  runtimeConfig: () =>
    request<RuntimeConfigView>("/api/system/runtime-config"),
  updateRuntimeConfig: (patch: {
    datax?: {
      apiKey?: string | null;
      baseUrl?: string | null;
      dailyBudgetUsd?: number | null;
      minIntervalMs?: number | null;
      timeoutMs?: number | null;
    };
    agent?: {
      provider?: string | null;
      model?: string | null;
      apiKey?: string | null;
      baseUrl?: string | null;
      apiFormat?: string | null;
    };
    mcp?: { token?: string | null };
  }) =>
    request<RuntimeConfigView>("/api/system/runtime-config", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  createPublishEpisode: (input: {
    id?: string;
    episode?: number | null;
    name: string;
    dir?: string;
    schedule?: string | null;
    libraryItemId?: number | null;
  }) =>
    request<{ episode: { id: string; name: string } }>("/api/publish/episodes", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  publishLegacyEpisode: (id: string) =>
    request<LegacyPublishEpisodeDetail>(
      `/api/publish/legacy/episodes/${encodeURIComponent(id)}`,
    ),
  updatePublishTask: (
    episodeId: string,
    platform: string,
    patch: {
      state: string;
      detail?: string;
      url?: string | null;
      tabId?: number | null;
      publishedAt?: string | null;
      publishedTitle?: string | null;
    },
  ) =>
    request<LegacyPublishTask>(
      `/api/publish/episodes/${encodeURIComponent(episodeId)}/tasks/${encodeURIComponent(platform)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),

  jobs: (personaId: string, status?: string) => {
    const search = new URLSearchParams({ personaId });
    if (status) search.set("status", status);
    return request<{ items: Job[] }>(`/api/jobs?${search.toString()}`);
  },
  job: (id: string) => request<Job>(`/api/jobs/${encodeURIComponent(id)}`),
  cancelJob: (id: string) =>
    request<Job>(`/api/jobs/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    }),
  retryJob: (id: string) =>
    request<Job>(`/api/jobs/${encodeURIComponent(id)}/retry`, {
      method: "POST",
    }),
  enqueueDiscover: (personaId: string, platforms?: Platform[]) =>
    request<{ job: Job }>(
      `/api/personas/${encodeURIComponent(personaId)}/jobs/discover`,
      { method: "POST", body: JSON.stringify({ platforms }) },
    ),
  enqueueRefreshBenchmarks: (personaId: string) =>
    request<{ job: Job }>(
      `/api/personas/${encodeURIComponent(personaId)}/jobs/refresh-benchmarks`,
      { method: "POST" },
    ),
  enqueueSyncBenchmark: (personaId: string, benchmarkId: number) =>
    request<{ job: Job }>(
      `/api/personas/${encodeURIComponent(personaId)}/jobs/sync-benchmark`,
      { method: "POST", body: JSON.stringify({ benchmarkId }) },
    ),
  enqueueImportContent: (
    personaId: string,
    input: {
      url: string;
      target?: "library" | "benchmark" | "both";
      folderId?: number;
      folderName?: string;
      notes?: string;
      title?: string;
    },
  ) =>
    request<{ job: Job }>(
      `/api/personas/${encodeURIComponent(personaId)}/jobs/import`,
      { method: "POST", body: JSON.stringify(input) },
    ),
  schedule: (personaId: string) =>
    request<PersonaSchedule>(
      `/api/personas/${encodeURIComponent(personaId)}/schedule`,
    ),
  updateSchedule: (
    personaId: string,
    patch: Partial<
      Pick<
        PersonaSchedule,
        "enabled" | "intelTime" | "reviewTime" | "timezone" | "platforms"
      >
    >,
  ) =>
    request<PersonaSchedule>(
      `/api/personas/${encodeURIComponent(personaId)}/schedule`,
      { method: "PUT", body: JSON.stringify(patch) },
    ),
  reviews: (personaId: string, limit = 30) =>
    request<{ items: ReviewSnapshot[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/reviews?limit=${limit}`,
    ),
  attachmentsList: (personaId: string, limit = 200) =>
    request<{ items: AttachmentRecord[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/attachments?limit=${limit}`,
    ),
  attachmentUsage: (personaId: string) =>
    request<{ count: number; bytes: number; limitBytes: number }>(
      `/api/personas/${encodeURIComponent(personaId)}/attachments/usage`,
    ),
  uploadLibraryAttachment: (
    personaId: string,
    input: { dataUrl: string; name?: string },
  ) =>
    request<AttachmentRecord>(
      `/api/personas/${encodeURIComponent(personaId)}/library/attachments`,
      { method: "POST", body: JSON.stringify(input) },
    ),
  deleteAttachment: (personaId: string, attachmentId: string) =>
    request<{ deleted: boolean; bytes: number }>(
      `/api/personas/${encodeURIComponent(personaId)}/attachments/${encodeURIComponent(attachmentId)}`,
      { method: "DELETE" },
    ),
  cleanupAttachments: (personaId: string) =>
    request<{
      removed: number;
      freedBytes: number;
      usage: { count: number; bytes: number; limitBytes: number };
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/attachments/cleanup`,
      { method: "POST" },
    ),
  runReview: (personaId: string) =>
    request<{ job: Job }>(
      `/api/personas/${encodeURIComponent(personaId)}/reviews/run`,
      { method: "POST" },
    ),
  analyzeContent: (
    personaId: string,
    platform: Platform,
    postId: string,
  ) =>
    request<{
      job: Job | null;
      analysis?: ContentAnalysis | null;
      rewrites?: ContentRewriteDraft[];
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/content/${platform}/${encodeURIComponent(postId)}/analyze`,
      { method: "POST" },
    ),
  contentAnalysis: (
    personaId: string,
    platform: Platform,
    postId: string,
  ) =>
    request<{
      analysis: ContentAnalysis | null;
      rewrites?: ContentRewriteDraft[];
      job: Job | null;
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/content/${platform}/${encodeURIComponent(postId)}/analysis`,
    ),
  rewriteContent: (
    personaId: string,
    platform: Platform,
    postId: string,
    input: {
      mode: "generate" | "refine";
      style?: "oral" | "xhs" | "tutorial" | "story" | "contrarian";
      targetPlatform?: string;
      instruction?: string;
      currentDraft?: {
        title: string;
        hook?: string;
        body: string;
        tags?: string[];
      };
      history?: Array<{ role: "user" | "assistant"; content: string }>;
    },
  ) =>
    request<{ draft: ContentRewriteDraft; rewrites: ContentRewriteDraft[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/content/${platform}/${encodeURIComponent(postId)}/rewrite`,
      { method: "POST", body: JSON.stringify(input) },
    ),
  importContent: (
    personaId: string,
    input: {
      url: string;
      target?: "library" | "benchmark" | "both";
      folderId?: number;
      folderName?: string;
      notes?: string;
      title?: string;
    },
  ) =>
    request<ContentImportResult>(
      `/api/personas/${encodeURIComponent(personaId)}/content/import`,
      { method: "POST", body: JSON.stringify(input) },
    ),
};
