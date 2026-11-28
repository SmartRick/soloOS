import type { PostMetrics } from "./index.js";

export const ENGAGEMENT_FORMULA = "赞 + 2×评论 + 2×收藏 + 3×转发";

export type EngagementBasis = "views" | "followers" | "unavailable";

export interface EngagementRate {
  value: number | null;
  basis: EngagementBasis;
  denominator: number | null;
}

export function engagementRate(
  metrics: PostMetrics,
  options: { views?: number | null; followers?: number | null },
): EngagementRate {
  const engagement =
    (metrics.likes ?? 0) +
    2 * (metrics.comments ?? 0) +
    2 * (metrics.favorites ?? 0) +
    3 * (metrics.shares ?? 0);
  if (options.views != null && options.views > 0)
    return { value: engagement / options.views, basis: "views", denominator: options.views };
  if (options.followers != null && options.followers > 0)
    return {
      value: engagement / options.followers,
      basis: "followers",
      denominator: options.followers,
    };
  return { value: null, basis: "unavailable", denominator: null };
}

export function metricBasisLabel(basis: EngagementBasis): string {
  if (basis === "views") return "互动 / 播放";
  if (basis === "followers") return "互动 / 粉丝";
  return "缺少播放与粉丝，无法计算率";
}
