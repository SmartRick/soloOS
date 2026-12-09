import { randomUUID } from "node:crypto";
import type { DataXArchiveRepository } from "@maitian/db";
import { JsonArchive } from "./archive.js";
import {
  DataXApiError,
  DataXBudgetError,
  DataXConfigError,
  type DataXCallOptions,
  type DataXClientConfig,
  type DataXEnvelope,
} from "./types.js";
import {
  buildQuery,
  capabilityToPath,
  dayKey,
  defaultCacheTtl,
  isPostRequest,
  sha256,
  sleep,
  stableStringify,
} from "./utils.js";

const DEFAULT_MAX_PRICE = "0.10";

class SerialRateLimiter {
  private tail: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(private readonly minIntervalMs: number) {}

  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      const wait = this.minIntervalMs - (Date.now() - this.last);
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      return fn();
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export class DataXClient {
  private baseUrl: string;
  private apiKey: string;
  private dailyBudgetUsd: number;
  private timeoutMs: number;
  private readonly source: string;
  private readonly fetchImpl: typeof fetch;
  private limiter: SerialRateLimiter;
  private readonly archiveFile: JsonArchive;

  constructor(private readonly config: DataXClientConfig) {
    this.baseUrl = (config.baseUrl ?? "https://api.dataxapi.com").replace(/\/+$/, "");
    this.apiKey = config.apiKey.trim();
    this.dailyBudgetUsd = config.dailyBudgetUsd ?? 2;
    this.timeoutMs = config.timeoutMs ?? 120_000;
    this.source = config.source ?? "maitian";
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.limiter = new SerialRateLimiter(config.minIntervalMs ?? 250);
    this.archiveFile = new JsonArchive(config.dataDir);
  }

  reconfigure(patch: {
    apiKey?: string;
    baseUrl?: string;
    dailyBudgetUsd?: number;
    minIntervalMs?: number;
    timeoutMs?: number;
  }): void {
    if (patch.apiKey !== undefined) this.apiKey = patch.apiKey.trim();
    if (patch.baseUrl !== undefined) {
      this.baseUrl = (patch.baseUrl.trim() || "https://api.dataxapi.com").replace(/\/+$/, "");
    }
    if (patch.dailyBudgetUsd !== undefined && Number.isFinite(patch.dailyBudgetUsd)) {
      this.dailyBudgetUsd = Math.max(0, patch.dailyBudgetUsd);
    }
    if (patch.timeoutMs !== undefined && Number.isFinite(patch.timeoutMs)) {
      this.timeoutMs = Math.max(1000, patch.timeoutMs);
    }
    if (patch.minIntervalMs !== undefined && Number.isFinite(patch.minIntervalMs)) {
      this.limiter = new SerialRateLimiter(Math.max(0, patch.minIntervalMs));
    }
  }

  get configured(): boolean {
    return this.apiKey.length > 0;
  }

  async call<T = unknown>(
    capability: string,
    params: Record<string, unknown> = {},
    options: DataXCallOptions = {},
  ): Promise<DataXEnvelope<T>> {
    if (!this.configured) {
      throw new DataXConfigError("DATAXAPI_API_KEY is not configured");
    }

    const paramsHash = sha256(stableStringify({ capability, params }));
    const cacheTtl =
      options.cacheTtlMs === 0 ? 0 : (options.cacheTtlMs ?? defaultCacheTtl(capability));
    if (!options.skipCache && cacheTtl > 0) {
      const cached = this.config.archive.getCache(capability, paramsHash);
      if (cached) return cached as DataXEnvelope<T>;
    }

    const today = dayKey();
    const maxPrice = options.maxPrice ?? DEFAULT_MAX_PRICE;
    const budget = this.dailyBudgetUsd > 0 ? this.dailyBudgetUsd : Number.POSITIVE_INFINITY;
    const spent = this.config.archive.spendToday(today);
    const maxPriceNumber = Number(maxPrice);
    if (Number.isFinite(maxPriceNumber) && spent + maxPriceNumber > budget) {
      throw new DataXBudgetError(
        `DataXAPI daily budget reached: spent $${spent.toFixed(4)} of $${budget.toFixed(4)}, next call may cost up to $${maxPrice}`,
      );
    }

    const method = isPostRequest(params) ? "POST" : "GET";
    const path = capabilityToPath(capability);
    const query = method === "GET" ? buildQuery(params) : "";
    const url = `${this.baseUrl}${path}${query}`;
    const idempotencyKey = options.idempotencyKey ?? randomUUID();
    const archiveId = this.config.archive.startCall({
      capability,
      method,
      path: `${path}${query}`,
      params,
      idempotencyKey,
      source: options.source ?? this.source,
      endUser: options.endUser,
    });

    const headers: Record<string, string> = {
      accept: "application/json",
      authorization: `Bearer ${this.apiKey}`,
      "idempotency-key": idempotencyKey,
      "x-max-price": maxPrice,
      "x-source": options.source ?? this.source,
    };
    if (options.endUser) headers["x-end-user"] = options.endUser;
    if (method === "POST") headers["content-type"] = "application/json";

    const started = Date.now();
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await this.limiter.run(() =>
          this.fetchImpl(url, {
            method,
            headers,
            body: method === "POST" ? JSON.stringify(params) : undefined,
            signal: options.signal
              ? AbortSignal.any([options.signal, AbortSignal.timeout(this.timeoutMs)])
              : AbortSignal.timeout(this.timeoutMs),
          }),
        );

        const text = await response.text();
        let envelope: DataXEnvelope<T>;
        try {
          envelope = JSON.parse(text) as DataXEnvelope<T>;
        } catch {
          const err = new DataXApiError(
            `DataXAPI returned non-JSON (HTTP ${response.status})`,
            {
              code: "invalid_response",
              httpStatus: response.status,
              envelope: text.slice(0, 2000),
            },
          );
          if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
            lastError = err;
            await sleep(400 * 2 ** attempt);
            continue;
          }
          this.config.archive.finishCall(archiveId, {
            status: "error",
            code: "invalid_response",
            httpStatus: response.status,
            responsePath: "",
            error: { message: err.message, body: text.slice(0, 2000) },
            durationMs: Date.now() - started,
          });
          throw err;
        }

        const amount = Number(envelope.meta?.billing?.amount ?? 0);
        const balance = envelope.meta?.billing?.balance_after
          ? Number(envelope.meta.billing.balance_after)
          : null;
        const ok = response.ok && envelope.code === "ok";
        if (
          !ok &&
          attempt < 2 &&
          !envelope.charged &&
          (response.status === 429 || response.status >= 500 || envelope.retry)
        ) {
          lastError = new DataXApiError(envelope.message ?? `DataXAPI error: ${envelope.code}`, {
            code: envelope.code,
            httpStatus: response.status,
            requestId: envelope.request_id,
            charged: envelope.charged,
            retry: envelope.retry,
            envelope,
          });
          await sleep(400 * 2 ** attempt);
          continue;
        }
        const responsePath = await this.archiveFile.write(
          { capability, params, httpStatus: response.status, response: envelope },
          envelope.request_id,
        );
        this.config.archive.finishCall(archiveId, {
          requestId: envelope.request_id,
          status: ok ? "ok" : "error",
          code: envelope.code,
          httpStatus: response.status,
          amountUsd: amount,
          balanceAfter: Number.isFinite(balance) ? balance : null,
          response: envelope,
          responsePath,
          durationMs: Date.now() - started,
          error: ok ? undefined : envelope,
        });
        if (amount > 0) this.config.archive.addSpend(today, capability, amount);

        if (!ok) {
          throw new DataXApiError(envelope.message ?? `DataXAPI error: ${envelope.code}`, {
            code: envelope.code,
            httpStatus: response.status,
            requestId: envelope.request_id,
            charged: envelope.charged,
            retry: envelope.retry,
            envelope,
          });
        }

        if (cacheTtl > 0) {
          this.config.archive.setCache(capability, paramsHash, envelope, cacheTtl);
        }
        return envelope;
      } catch (error) {
        lastError = error;
        if (error instanceof DataXApiError) throw error;
        const aborted = options.signal?.aborted === true;
        if (!aborted && attempt < 2) {
          const status = (error as { status?: number }).status;
          if (status === undefined || status === 429 || status >= 500) {
            await sleep(400 * 2 ** attempt);
            continue;
          }
        }
        const message = error instanceof Error ? error.message : String(error);
        this.config.archive.finishCall(archiveId, {
          status: "error",
          code: aborted ? "aborted" : "transport_error",
          responsePath: "",
          error: { message },
          durationMs: Date.now() - started,
        });
        throw new DataXApiError(message, {
          code: aborted ? "aborted" : "transport_error",
          envelope: error,
        });
      }
    }

    throw lastError;
  }

  async callPage<T = unknown>(
    capability: string,
    params: Record<string, unknown> = {},
    options: DataXCallOptions = {},
  ): Promise<{ items: T[]; nextCursor: string | null; envelope: DataXEnvelope<T> }> {
    const envelope = await this.call<T>(capability, params, options);
    const items = envelope.data?.items ?? (envelope.data?.item ? [envelope.data.item] : []);
    return {
      items,
      nextCursor: envelope.page?.next_cursor ?? null,
      envelope,
    };
  }
}
