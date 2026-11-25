import { createHash } from "node:crypto";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function capabilityToPath(capability: string): string {
  return `/v1/${capability.split(".").join("/")}`;
}

export function isPostRequest(params: Record<string, unknown>): boolean {
  return Array.isArray(params.ids) || Array.isArray(params.keywords);
}

export function buildQuery(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value == null || value === "") continue;
    if (Array.isArray(value)) {
      search.set(key, value.join(","));
    } else {
      search.set(key, String(value));
    }
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

export function defaultCacheTtl(capability: string): number {
  if (capability.endsWith(".users.get")) return 3 * DAY;
  if (capability.endsWith(".users.notes.list") || capability.endsWith(".users.videos.list")) return 6 * HOUR;
  if (capability.endsWith(".notes.search") || capability.endsWith(".videos.search")) return 6 * HOUR;
  if (capability.endsWith(".notes.get") || capability.endsWith(".videos.get")) return 7 * DAY;
  if (capability.endsWith(".metrics")) return 6 * HOUR;
  if (capability.endsWith(".transcript.get")) return 30 * DAY;
  if (capability.includes("trending") || capability.includes("trends")) return 1 * HOUR;
  if (capability.includes("media.get")) return 0;
  if (capability.includes("keywords.related")) return 7 * DAY;
  return 3 * HOUR;
}

export function safeFilename(url: string, fallback = "media"): string {
  try {
    const pathname = new URL(url).pathname;
    const base = pathname.split("/").filter(Boolean).pop();
    const clean = (base ?? fallback).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
    return clean || fallback;
  } catch {
    return fallback;
  }
}

export function dayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
