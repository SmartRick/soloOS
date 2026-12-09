import { PLATFORM_LABELS } from "./ui";
import { LegacyLogo } from "./LegacyLogo";

const ASSETS: Record<string, string> = {
  bilibili: "bilibili",
  douyin: "douyin",
  xiaohongshu: "xhs",
  xhs: "xhs",
  youtube: "youtube",
  x: "x",
  wechat: "wechat",
  channels: "channels",
  instagram: "instagram",
  threads: "threads",
};

export function PlatformLogo({
  platform,
  size = 18,
}: {
  platform: string;
  size?: number;
}) {
  const base = platform === "xiaohongshu" ? "xhs" : platform.split("@")[0] ?? platform;
  const asset = ASSETS[platform];
  const label = PLATFORM_LABELS[platform] ?? PLATFORM_LABELS[base] ?? base;
  if (asset) {
    return (
      <img
        className="platform-logo"
        src={`/brand/platforms/${asset}.svg`}
        alt={label}
        width={size}
        height={size}
        style={{ width: size, height: size }}
      />
    );
  }
  return <LegacyLogo platform={base} size={size} />;
}
