import type {
  BenchmarkAccount,
  LibraryItem,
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
  postCount: number;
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
}
export interface BenchmarkDetailData {
  benchmark: BenchmarkWithAuthor;
  posts: Post[];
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
};
