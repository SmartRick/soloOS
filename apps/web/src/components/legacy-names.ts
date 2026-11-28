// Legacy `PN` labels from src/web/mt.js. The site name replaces `zsz` at
// runtime in the legacy page, so callers pass it when they have it.
export const LEGACY_PLATFORM_NAMES: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
  channels: "视频号",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
  zsz: "知识站",
};

export function legacyPlatformName(
  platform: string,
  siteName?: string,
): string {
  const base = String(platform).split("@")[0] ?? platform;
  if (base === "zsz" && siteName) return siteName;
  return LEGACY_PLATFORM_NAMES[base] ?? "";
}
