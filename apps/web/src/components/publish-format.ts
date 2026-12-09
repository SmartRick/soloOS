import type { LegacyPublishEpisode } from "../api";

export const pad = (value: number) => String(value).padStart(2, "0");

export function when(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fmt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

export function coverUrl(episode: LegacyPublishEpisode): string {
  const key = episode.covers.includes("3x4")
    ? "3x4"
    : episode.covers.includes("4x3")
      ? "4x3"
      : (episode.covers[0] ?? "");
  return `/api/publish/episodes/${encodeURIComponent(episode.id)}/cover?k=${encodeURIComponent(key)}&v=${encodeURIComponent(episode.coverVer)}`;
}

export function whenMs(value: string | null): number {
  if (!value) return NaN;
  const normalized = String(value).replace(" ", "T");
  return Date.parse(normalized);
}

export function hm(ms: number): string {
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
