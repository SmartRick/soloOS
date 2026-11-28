export interface DataXEnvelope<T = unknown> {
  code: string;
  request_id: string;
  data?: {
    item?: T;
    items?: T[];
    missing?: unknown[];
  };
  page?: {
    next_cursor?: string | null;
    cursor_expires_at?: string;
    has_more?: boolean;
    returned?: number;
  };
  warnings?: Array<{ code: string; message?: string }>;
  meta?: {
    capability?: string;
    result_status?: string;
    fetched_at?: string;
    cached?: boolean;
    replayed?: boolean;
    unavailable?: Record<string, string>;
    billing?: {
      amount?: string;
      currency?: string;
      balance_after?: string;
    };
  };
  message?: string;
  charged?: boolean;
  retry?: unknown;
}

export interface DataXPostMetrics {
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  favorites?: number | null;
}

export interface DataXPost {
  id: string;
  url?: string;
  type?: string;
  title?: string | null;
  text?: string | null;
  lang?: string | null;
  published_at?: string | null;
  author?: {
    id?: string;
    username?: string;
    name?: string;
    avatar_url?: string;
    followers?: number | null;
  };
  metrics?: DataXPostMetrics;
  hashtags?: string[];
  images?: string[] | null;
  duration?: number | null;
  cover_url?: string | null;
  ext?: Record<string, unknown>;
}

export interface DataXAccount {
  id: string;
  username?: string;
  name?: string;
  url?: string;
  bio?: string;
  avatar_url?: string;
  verified?: boolean;
  metrics?: {
    followers?: number | null;
    following?: number | null;
    posts?: number | null;
  };
  ext?: {
    uid?: string;
    likes?: number;
    is_live?: boolean;
    live_room_id?: string;
    has_shop?: boolean;
    verified_label?: string;
    ip_location?: string;
    gender?: string;
    location?: string;
  };
}

export interface DataXMediaFile {
  kind: string;
  index?: number | null;
  quality?: string;
  width?: number;
  height?: number;
  codec?: string;
  bitrate?: number;
  size?: number;
  format?: string;
  duration?: number;
  lang?: string | null;
  watermark?: boolean;
  url: string;
  backup_urls?: string[];
  expires_at?: string;
  stable_url?: string;
  live?: { url?: string; duration?: number } | null;
}

export interface DataXTranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string | number | null;
  words?: Array<{ start: number; end: number; text: string }>;
}

export interface DataXTranscript {
  post_id: string;
  status: "done" | "pending" | "processing" | string;
  job?: string | null;
  retry_after_seconds?: number | null;
  text?: string;
  segments?: DataXTranscriptSegment[];
  duration?: number | null;
  post?: DataXPost;
  ext?: {
    source?: string;
    srt?: string;
    charged_in?: string;
  };
}

export interface DataXMedia {
  post_id: string;
  type: string;
  title?: string | null;
  author?: { id?: string; name?: string };
  duration?: number;
  files: DataXMediaFile[];
}

export interface DataXCursorPage<T> {
  items: T[];
  nextCursor: string | null;
  envelope: DataXEnvelope<T>;
}

export class DataXApiError extends Error {
  constructor(
    message: string,
    readonly options: {
      code: string;
      httpStatus?: number;
      requestId?: string;
      charged?: boolean;
      retry?: unknown;
      envelope?: unknown;
    },
  ) {
    super(message);
    this.name = "DataXApiError";
  }
}

export class DataXBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataXBudgetError";
  }
}

export class DataXConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataXConfigError";
  }
}

export interface DataXClientConfig {
  apiKey: string;
  baseUrl?: string;
  dataDir: string;
  archive: import("@maitian/db").DataXArchiveRepository;
  dailyBudgetUsd?: number;
  minIntervalMs?: number;
  timeoutMs?: number;
  source?: string;
  fetchImpl?: typeof fetch;
}

export interface DataXCallOptions {
  maxPrice?: string;
  idempotencyKey?: string;
  cacheTtlMs?: number;
  skipCache?: boolean;
  source?: string;
  endUser?: string;
  signal?: AbortSignal;
}
