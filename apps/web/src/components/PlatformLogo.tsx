import { PLATFORM_LABELS } from "./ui";

const ASSETS: Record<string, string> = {
  bilibili: "bilibili", douyin: "douyin", xiaohongshu: "xhs", xhs: "xhs",
  youtube: "youtube", x: "x", wechat: "wechat", channels: "channels", instagram: "instagram", threads: "threads", zsz: "zsz",
};

export function PlatformLogo({ platform }: { platform: string }) {
  const asset = ASSETS[platform];
  const label = PLATFORM_LABELS[platform] ?? platform;
  return asset
    ? <img className="platform-logo" src={`/brand/platforms/${asset}.svg`} alt={label} width="20" height="20" />
    : <span className="platform-logo platform-logo-fallback" aria-label={label}>{label.slice(0, 1)}</span>;
}
