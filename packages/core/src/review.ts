import type {
  BenchmarkRepository,
  InsightRepository,
  LibraryRepository,
  PersonaRepository,
  PostRepository,
  PublishRepository,
  RecommendationRepository,
  ReviewRepository,
  ReviewSnapshot,
} from "@maitian/db";
import { engagementOf } from "@maitian/shared";

function dayKey(timeZone = "Asia/Shanghai"): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
}

function localDay(value: string | null, timeZone: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone }).format(date);
}

export class ReviewService {
  constructor(
    private readonly personas: PersonaRepository,
    private readonly benchmarks: BenchmarkRepository,
    private readonly posts: PostRepository,
    private readonly recommendations: RecommendationRepository,
    private readonly library: LibraryRepository,
    private readonly reviews: ReviewRepository,
    private readonly publish?: PublishRepository,
    private readonly insights?: InsightRepository,
  ) {}

  async daily(
    personaId: string,
    options: { day?: string; timeZone?: string } = {},
  ): Promise<ReviewSnapshot> {
    const persona = this.personas.get(personaId);
    if (!persona) throw new Error(`persona not found: ${personaId}`);
    const timeZone = options.timeZone ?? "Asia/Shanghai";
    const day = options.day ?? dayKey(timeZone);
    const benchmarks = this.benchmarks.list(personaId);
    const activeBenchmarks = benchmarks.filter((item) => item.active);
    const posts = this.posts.listByPersona(personaId, 1000);
    const recommendations = this.recommendations.list(personaId, day);
    const library = this.library.list(personaId);
    const activeLibrary = library.filter((item) => item.status !== "archived");
    const newPosts = posts.filter(
      (post) =>
        localDay(post.publishedAt, timeZone) === day ||
        localDay(post.firstSeenAt, timeZone) === day,
    );
    const platformMap = new Map<string, number>();
    for (const post of posts) {
      platformMap.set(post.platform, (platformMap.get(post.platform) ?? 0) + 1);
    }
    const avgScore = recommendations.length
      ? recommendations.reduce((sum, item) => sum + item.score, 0) /
        recommendations.length
      : 0;
    const medianEngagement = (() => {
      const values = posts
        .map((post) => engagementOf(post.metrics))
        .filter((value) => value > 0)
        .sort((a, b) => a - b);
      if (!values.length) return 0;
      const mid = Math.floor(values.length / 2);
      return values.length % 2
        ? values[mid]!
        : ((values[mid - 1] ?? 0) + (values[mid] ?? 0)) / 2;
    })();
    const linkedEpisodeIds = new Set(
      activeLibrary
        .map((item) => item.episodeId)
        .filter((value): value is string => Boolean(value)),
    );
    const publishSummary = (() => {
      if (!this.publish) return null;
      const episodes = this.publish.episodes();
      let publishedTasks = 0;
      let awaitingTasks = 0;
      let scheduledTasks = 0;
      let totalViews = 0;
      for (const ep of episodes) {
        const tasks = this.publish.getTasks(ep.id);
        for (const t of tasks) {
          if (t.state === "published") publishedTasks += 1;
          else if (t.state === "awaiting_user") awaitingTasks += 1;
          else if (t.state === "scheduled") scheduledTasks += 1;
        }
        const latestByPlatform = new Map<string, number>();
        for (const m of this.publish.metricsForEpisode(ep.id, 500)) {
          if (!latestByPlatform.has(m.platform) && m.views != null) {
            latestByPlatform.set(m.platform, m.views);
          }
        }
        for (const v of latestByPlatform.values()) totalViews += v;
      }
      const latestFans = new Map<string, number>();
      for (const row of this.publish.followers({ days: 30 })) {
        if (row.total != null) latestFans.set(row.platform, row.total);
      }
      let totalFollowers = 0;
      for (const v of latestFans.values()) totalFollowers += v;
      return {
        episodes: episodes.length,
        linkedEpisodes: linkedEpisodeIds.size,
        publishedTasks,
        awaitingTasks,
        scheduledTasks,
        totalViews,
        totalFollowers,
      };
    })();
    const insightCount = this.insights
      ? this.insights.list(personaId, 200).length
      : 0;

    const metrics = {
      day,
      timeZone,
      recommendations: recommendations.length,
      avgScore: Number(avgScore.toFixed(1)),
      newPosts: newPosts.length,
      collectedPosts: posts.length,
      benchmarks: activeBenchmarks.length,
      followers: activeBenchmarks.reduce(
        (sum, item) => sum + (item.followers ?? 0),
        0,
      ),
      medianEngagement,
      library: {
        total: activeLibrary.length,
        saved: activeLibrary.filter((item) => item.status === "saved").length,
        scripting: activeLibrary.filter((item) => item.status === "scripting")
          .length,
        used: activeLibrary.filter((item) => item.status === "used").length,
        linkedToPublish: linkedEpisodeIds.size,
      },
      insights: insightCount,
      ...(publishSummary ? { publish: publishSummary } : {}),
      platforms: [...platformMap.entries()]
        .map(([platform, count]) => ({ platform, count }))
        .sort((a, b) => b.count - a.count),
      topAccounts: activeBenchmarks
        .slice()
        .sort((a, b) => (b.followers ?? 0) - (a.followers ?? 0))
        .slice(0, 3)
        .map((item) => ({
          id: item.id,
          name: item.name,
          platform: item.platform,
          followers: item.followers,
        })),
    };
    const platformText = metrics.platforms
      .map((item) => `${item.platform} ${item.count} 条`)
      .join("、");
    const publishText =
      publishSummary && publishSummary.episodes > 0
        ? `发布中控共 ${publishSummary.episodes} 期（本画像关联 ${publishSummary.linkedEpisodes} 期），累计播放 ${publishSummary.totalViews.toLocaleString("zh-CN")}、全平台自有粉丝 ${publishSummary.totalFollowers.toLocaleString("zh-CN")}${publishSummary.awaitingTasks ? `，待人工点发布 ${publishSummary.awaitingTasks} 个任务` : ""}。`
        : "";
    const summary = [
      `今日采集到 ${newPosts.length} 条新作品，生成 ${recommendations.length} 条推荐，平均匹配分 ${metrics.avgScore}。`,
      `当前跟踪 ${metrics.benchmarks} 个对标账号，粉丝池约 ${metrics.followers.toLocaleString("zh-CN")}。`,
      `内容库 ${metrics.library.total} 条：待整理 ${metrics.library.saved}、创作中 ${metrics.library.scripting}、已完成 ${metrics.library.used}。`,
      publishText,
      platformText ? `平台分布：${platformText}。` : "",
      metrics.topAccounts.length
        ? `体量前三：${metrics.topAccounts.map((item) => `${item.name}（${item.followers ?? "—"} 粉）`).join("、")}。`
        : "",
    ]
      .filter(Boolean)
      .join("");
    return this.reviews.save({
      personaId,
      day,
      kind: "daily",
      summary,
      metrics,
    });
  }

  list(personaId: string, limit = 30): ReviewSnapshot[] {
    return this.reviews.list(personaId, limit);
  }
}
