export const LEGACY_PLATFORM_NAMES: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
  xiaohongshu: "小红书",
  channels: "视频号",
  kuaishou: "快手",
  zhihu: "知乎",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
};

export function legacyPlatformName(platform: string): string {
  const base = String(platform).split("@")[0] ?? platform;
  return LEGACY_PLATFORM_NAMES[base] ?? base;
}
