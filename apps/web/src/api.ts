import type {
  BenchmarkAccount,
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
  time: string;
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

export interface RecommendationWithPost extends Recommendation {
  post: Post | null;
}

export interface ContentDetailData {
  post: Post;
  author: PostAuthor | null;
  analysis: ContentAnalysis | null;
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
  conv: {
    reg: number | null;
    vip: number | null;
    orders: number | null;
    revenue: number | null;
  } | null;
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
  campaign: string;
  siteOn: boolean;
  siteSalesOnly: boolean;
  siteName: string;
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

export interface LegacyPublishWidgetGuide {
  enabled: boolean;
  code: string;
  html: string;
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
  siteOn: boolean;
  siteName: string;
  siteSalesOnly: boolean;
  siteError: string;
  integrations: {
    feishu: {
      webhook: string;
      login: boolean;
      lastTest: { ok?: boolean; error?: string; ts?: string } | null;
    };
    site: {
      enabled: boolean;
      salesOnly: boolean;
      shopName: string;
      name: string;
      base: string;
      adminPath: string;
      coursesApi: string;
      dashboardApi: string;
      coursePath: string;
      logo: string;
      lastTest: { ok?: boolean; error?: string; ts?: string } | null;
      summary: { reg: number; revenue: number } | null;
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

export interface LegacyPublishConvert {
  episodes: LegacyPublishEpisode[];
  siteOn: boolean;
  siteSalesOnly: boolean;
  siteName: string;
  siteLogo: boolean;
  learn: string;
  site: LegacyPublishBoard["site"];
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
  siteOn: boolean;
  siteSalesOnly: boolean;
  siteName: string;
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
  siteOn: boolean;
  siteSalesOnly: boolean;
  siteName: string;
  siteLogo: boolean;
  learn: string;
  driver: string;
  episodes: LegacyPublishEpisode[];
  actions: Array<{ type: string; done?: boolean; startedAt?: string }>;
  site: {
    days: Array<{
      day: string;
      reg: number | null;
      vip: number | null;
      orders: number | null;
      revenue: number | null;
      refund: number | null;
      paidUsers: number | null;
      visitors: number | null;
    }>;
    channels: Array<{
      source: string;
      label: string;
      reg: number | null;
      vip: number | null;
      orders: number | null;
      revenue: number | null;
      updatedAt: string;
    }>;
    campaigns: Array<{
      campaign: string;
      sources: string;
      reg: number | null;
      vip: number | null;
      orders: number | null;
      revenue: number | null;
      updatedAt: string;
    }>;
    campaignsOn: boolean;
    sales?: LegacyPublishSalesSummary;
  };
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
    chrome: boolean;
    metricsDay: string;
    doctorDay: string;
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

export interface LegacyPublishSalesSummary {
  today: string;
  syncedAt: string | null;
  error: string;
  periods: {
    today: LegacyPublishSalesPeriod;
    week: LegacyPublishSalesPeriod;
    month: LegacyPublishSalesPeriod;
  };
  trend: Array<{
    day: string;
    orders: number | null;
    revenue: number | null;
    refund: number | null;
    provisional: boolean;
  }>;
  recentOrders: Array<{
    id: string;
    title: string;
    amount: number | null;
    status: string;
    time: string | null;
    kind: string | null;
  }>;
  ordersSyncedAt: string | null;
  ordersError: string;
}

export interface LegacyPublishSalesPeriod {
  days: number;
  complete: boolean;
  orders: number | null;
  revenue: number | null;
  refund: number | null;
  net: number | null;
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

  personas: () => request<{ items: Persona[] }>("/api/personas"),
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
  discover: (personaId: string, platforms?: Platform[]) =>
    request<DiscoverResult>(
      `/api/personas/${encodeURIComponent(personaId)}/discover`,
      {
        method: "POST",
        body: JSON.stringify({ platforms }),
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
    q?: string;
    limit?: number;
    offset?: number;
  }) => {
    const search = new URLSearchParams();
    if (params?.capability) search.set("capability", params.capability);
    if (params?.q) search.set("q", params.q);
    if (params?.limit) search.set("limit", String(params.limit));
    if (params?.offset) search.set("offset", String(params.offset));
    return request<{ items: DataXCall[] }>(
      `/api/archive/calls?${search.toString()}`,
    );
  },
  media: (limit = 50) =>
    request<{ items: MediaAsset[] }>(`/api/archive/media?limit=${limit}`),
  archiveMedia: (
    platform: Platform,
    postId: string,
    kind?: "video" | "image",
  ) =>
    request<MediaAsset>("/api/media/archive", {
      method: "POST",
      body: JSON.stringify({ platform, postId, kind }),
    }),
  spend: () =>
    request<{
      totalUsd: number;
      byCapability: Array<{ capability: string; calls: number; usd: number }>;
    }>("/api/archive/spend"),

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
  publishLegacyConvert: () =>
    request<LegacyPublishConvert>("/api/publish/legacy/convert"),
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
  publishTestSite: (fields: {
    base?: string;
    adminPath?: string;
    dashboardApi?: string;
  }) =>
    request<{
      ok: boolean;
      error?: string;
      summary?: { reg: number; revenue: number };
    }>("/api/publish/site/test",
      { method: "POST", body: JSON.stringify(fields) },
    ),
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
  publishSyncSales: () =>
    request<{
      days: number;
      today: string;
      orders: number;
      error: string;
    }>("/api/publish/sales/sync", { method: "POST" }),
  publishSyncSite: () =>
    request<{
      days: number;
      channels: number;
      campaigns: number;
      campaignsOn: boolean;
    }>("/api/publish/site/sync", { method: "POST" }),
  publishCollectAccountTraffic: (skip?: string[]) =>
    request<Array<{ id: string; count?: number; error?: string }>>(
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
  attachmentUsage: (personaId: string) =>
    request<{ count: number; bytes: number; limitBytes: number }>(
      `/api/personas/${encodeURIComponent(personaId)}/attachments/usage`,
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
    request<{ job: Job }>(
      `/api/personas/${encodeURIComponent(personaId)}/content/${platform}/${encodeURIComponent(postId)}/analyze`,
      { method: "POST" },
    ),
  contentAnalysis: (
    personaId: string,
    platform: Platform,
    postId: string,
  ) =>
    request<{ analysis: ContentAnalysis | null; job: Job | null }>(
      `/api/personas/${encodeURIComponent(personaId)}/content/${platform}/${encodeURIComponent(postId)}/analysis`,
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
