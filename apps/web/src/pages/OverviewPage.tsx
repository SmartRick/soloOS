import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { LibraryFolder, LibraryItem, Platform, Post } from "@maitian/shared";
import { engagementOf } from "@maitian/shared";
import {
  ArrowsClockwiseIcon,
  ArrowRightIcon,
  CalendarDotsIcon,
  CheckCircleIcon,
  CircleIcon,
  CoinsIcon,
  DatabaseIcon,
  FireIcon,
  HashIcon,
  LightbulbIcon,
  SparkleIcon,
} from "@phosphor-icons/react";
import {
  api,
  type BenchmarkWithAuthor,
  type Health,
  type InsightItem,
  type LegacyPublishEpisode,
  type RecommendationWithPost,
} from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import {
  Button,
  formatNumber,
  formatMoney,
  formatDate,
  PLATFORM_LABELS,
} from "../components/ui";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  EmptyState,
  FilterTabs,
  LoadingGrid,
  MetricStrip,
  Notice,
} from "../components/WorkspaceUi";
import {
  EChart,
  ECHART_TOOLTIP_BASE,
  escapeTooltipHtml,
  hexToRgba,
  platformColor,
  type EChartsCoreOption,
} from "../components/EChart";
import { ContentDetail } from "../components/ContentDetail";
import { Cover } from "../components/Cover";
import { stageLabel } from "../components/LibraryEditor";
import { PlatformLogo } from "../components/PlatformLogo";
import { StatusChip } from "../components/PublishUi";

type Spend = Awaited<ReturnType<typeof api.spend>>;

type Snapshot = {
  benchmarks: BenchmarkWithAuthor[];
  posts: Post[];
  recommendations: RecommendationWithPost[];
  library: LibraryItem[];
  folders: LibraryFolder[];
  insights: InsightItem[];
  episodes: LegacyPublishEpisode[];
  spend: Spend;
  day: string;
};

const INSIGHT_KIND_LABELS: Record<string, string> = {
  pattern: "爆款规律",
  hook: "开头钩子",
  topic: "选题方向",
  audience: "受众偏好",
  timing: "发布节奏",
  style: "表达风格",
  format: "内容形式",
};

function average(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function dayIsoLocal(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function postDay(post: Post): string | null {
  const raw = post.publishedAt || post.firstSeenAt;
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10) || null;
  return dayIsoLocal(parsed);
}

function episodeStage(ep: LegacyPublishEpisode): { state: string; label: string } {
  const active = ep.tasks.filter((t) => t.state !== "skipped");
  if (!active.length) return { state: "planned", label: "草稿" };
  if (active.some((t) => t.state === "failed" || t.state === "not_logged_in")) {
    return { state: "failed", label: "需处理" };
  }
  const todo = active.filter(
    (t) => t.state === "awaiting_user" || t.state === "filled",
  ).length;
  if (todo > 0) return { state: "awaiting_user", label: `${todo} 家待点发` };
  const pub = active.filter((t) => t.state === "published").length;
  if (pub === active.length) return { state: "published", label: "已发布" };
  if (pub > 0) return { state: "published", label: `已发 ${pub}/${active.length}` };
  if (active.some((t) => t.state === "scheduled")) {
    return { state: "scheduled", label: "已定时" };
  }
  return { state: "planned", label: "准备中" };
}

function Panel({
  title,
  note,
  action,
  className = "",
  children,
}: {
  title: string;
  note?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={"dashboard-panel " + className}>
      <header>
        <div className="min-w-0">
          <h3>{title}</h3>
          {note ? <p>{note}</p> : null}
        </div>
        {action ? <div className="dashboard-panel-action">{action}</div> : null}
      </header>
      {children}
    </section>
  );
}

export function OverviewPage({
  health,
  onNavigate,
}: {
  health: Health | null;
  onNavigate: (page: Page) => void;
}) {
  const navigate = useNavigate();
  const { current } = usePersona();
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [hotRange, setHotRange] = useState<"7d" | "all">("all");
  const [activityTab, setActivityTab] = useState<"library" | "publish">("library");
  const [activePost, setActivePost] = useState<Post | null>(null);

  useEffect(() => {
    if (!current) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void Promise.all([
      api.benchmarks(current.id),
      api.posts(current.id, { limit: 500 }),
      api.recommendations(current.id),
      api.library(current.id),
      api.folders(current.id),
      api.spend(),
      api.insights(current.id, { limit: 6 }).catch(() => ({ items: [] as InsightItem[] })),
      api
        .publishLegacyOverview()
        .catch(() => ({ episodes: [] as LegacyPublishEpisode[], now: "" })),
    ])
      .then(
        ([
          benchmarks,
          posts,
          recommendations,
          library,
          folders,
          spend,
          insights,
          publishOverview,
        ]) => {
          if (!active) return;
          setData({
            benchmarks: benchmarks.items,
            posts: posts.items,
            recommendations: recommendations.items,
            library: library.items,
            folders: folders.items,
            insights: insights.items,
            episodes: publishOverview.episodes,
            spend,
            day: recommendations.day,
          });
          setError("");
        },
      )
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [current?.id, refresh]);

  const stats = useMemo(() => {
    if (!data) return null;
    const nowMs = Date.now();
    const sevenDaysAgoMs = nowMs - 7 * 864e5;
    const activeBenchmarks = data.benchmarks.filter((item) => item.active);
    const activeLibrary = data.library.filter((item) => item.status !== "archived");

    // Per-platform aggregation
    const platforms = new Map<
      Platform,
      { posts: Post[]; benchmarks: number; recommendations: number }
    >();
    const ensure = (platform: Platform) => {
      if (!platforms.has(platform)) {
        platforms.set(platform, {
          posts: [],
          benchmarks: 0,
          recommendations: 0,
        });
      }
      return platforms.get(platform)!;
    };
    for (const post of data.posts) ensure(post.platform).posts.push(post);
    for (const benchmark of activeBenchmarks) ensure(benchmark.platform).benchmarks += 1;
    for (const recommendation of data.recommendations) {
      ensure(recommendation.platform).recommendations += 1;
    }
    const platformStats = [...platforms.entries()]
      .map(([platform, value]) => ({
        platform,
        label: PLATFORM_LABELS[platform] ?? platform,
        count: value.posts.length,
        benchmarks: value.benchmarks,
        recommendations: value.recommendations,
        avgLikes: Math.round(
          average(
            value.posts
              .map((post) => post.metrics.likes ?? 0)
              .filter((v) => v > 0),
          ),
        ),
        avgEngagement: Math.round(
          average(
            value.posts
              .map((post) => engagementOf(post.metrics))
              .filter((v) => v > 0),
          ),
        ),
      }))
      .sort((a, b) => b.count - a.count);

    // Recent 7-day post count
    const recent7dPosts = data.posts.filter((post) => {
      const ts = Date.parse(post.publishedAt || post.firstSeenAt || "");
      return Number.isFinite(ts) && ts >= sevenDaysAgoMs;
    });

    // Author avg engagement map for Top Benchmark Accounts table
    const authorEng = new Map<string, number[]>();
    for (const post of data.posts) {
      const key = `${post.platform}:${post.authorId || post.authorName}`;
      const arr = authorEng.get(key) ?? [];
      arr.push(engagementOf(post.metrics));
      authorEng.set(key, arr);
    }

    // Creation funnel: recommendations -> saved -> scripting -> used
    const savedCount = activeLibrary.filter((i) => i.status === "saved").length;
    const scriptingCount = activeLibrary.filter((i) => i.status === "scripting").length;
    const usedCount = activeLibrary.filter((i) => i.status === "used").length;
    const recSavedCount = data.recommendations.filter((r) => r.status === "saved").length;
    const recNewCount = data.recommendations.filter((r) => r.status === "new").length;
    const funnelStages = [
      { key: "rec", label: "今日推荐", value: data.recommendations.length, color: "#0071e3" },
      { key: "saved", label: stageLabel("saved"), value: savedCount, color: "#7b5cff" },
      { key: "scripting", label: stageLabel("scripting"), value: scriptingCount, color: "#d4a63c" },
      { key: "used", label: stageLabel("used"), value: usedCount, color: "#1f9d4c" },
    ];

    // 14-day posting / engagement trend
    const trendDays: string[] = [];
    for (let i = 13; i >= 0; i--) {
      trendDays.push(dayIsoLocal(new Date(nowMs - i * 864e5)));
    }
    const byDay = new Map<string, Post[]>();
    for (const d of trendDays) byDay.set(d, []);
    for (const post of data.posts) {
      const d = postDay(post);
      if (d && byDay.has(d)) byDay.get(d)!.push(post);
    }
    const dailyTrend = trendDays.map((day) => {
      const list = byDay.get(day) ?? [];
      const engs = list.map((p) => engagementOf(p.metrics));
      return {
        day,
        label: day.slice(5),
        count: list.length,
        avgEng: list.length ? Math.round(average(engs)) : 0,
      };
    });

    // Content format distribution (video vs image/text)
    const videoPosts = data.posts.filter((p) => p.type === "video");
    const imagePosts = data.posts.filter((p) => p.type !== "video");
    const formatSplit = [
      {
        name: "视频",
        count: videoPosts.length,
        avgEng: Math.round(average(videoPosts.map((p) => engagementOf(p.metrics)))),
        color: "#0071e3",
      },
      {
        name: "图文 / 动态",
        count: imagePosts.length,
        avgEng: Math.round(average(imagePosts.map((p) => engagementOf(p.metrics)))),
        color: "#ff6b35",
      },
    ].filter((s) => s.count > 0);

    // Hot hashtags aggregation
    const tagMap = new Map<string, { count: number; likes: number[] }>();
    for (const post of data.posts) {
      const seen = new Set<string>();
      for (const rawTag of post.hashtags ?? []) {
        const tag = rawTag.replace(/^#+/, "").trim();
        if (!tag || tag.length > 24 || seen.has(tag.toLowerCase())) continue;
        seen.add(tag.toLowerCase());
        const entry = tagMap.get(tag) ?? { count: 0, likes: [] };
        entry.count += 1;
        entry.likes.push(post.metrics.likes ?? 0);
        tagMap.set(tag, entry);
      }
    }
    const topTags = [...tagMap.entries()]
      .map(([tag, info]) => ({
        tag,
        count: info.count,
        avgLikes: Math.round(average(info.likes)),
      }))
      .sort((a, b) => b.count - a.count || b.avgLikes - a.avgLikes)
      .slice(0, 12);

    // Top viral posts (7d & all-time)
    const sortByEng = (list: Post[]) =>
      [...list]
        .sort((a, b) => engagementOf(b.metrics) - engagementOf(a.metrics))
        .slice(0, 6);
    const hotPostsAll = sortByEng(data.posts);
    const hotPosts7d = sortByEng(recent7dPosts);

    const totalCalls = data.spend.byCapability.reduce((sum, row) => sum + row.calls, 0);
    const latestSync = data.benchmarks
      .map((item) => item.lastPostsAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1);

    // Upcoming / recent publish episodes
    const recentEpisodes = [...data.episodes]
      .sort((a, b) => {
        const ta = Date.parse(a.schedule || a.publishAt || a.createdAt || "") || 0;
        const tb = Date.parse(b.schedule || b.publishAt || b.createdAt || "") || 0;
        return tb - ta;
      })
      .slice(0, 6);

    return {
      activeBenchmarks,
      activeLibrary,
      platformStats,
      recent7dCount: recent7dPosts.length,
      recSavedCount,
      recNewCount,
      savedCount,
      scriptingCount,
      usedCount,
      funnelStages,
      dailyTrend,
      hasTrendData: dailyTrend.some((d) => d.count > 0),
      formatSplit,
      topTags,
      hotPostsAll,
      hotPosts7d,
      totalCalls,
      latestSync,
      topBenchmarks: [...activeBenchmarks]
        .sort((a, b) => (b.followers ?? 0) - (a.followers ?? 0))
        .slice(0, 6)
        .map((bm) => {
          const vals =
            authorEng.get(`${bm.platform}:${bm.authorId}`) ??
            authorEng.get(`${bm.platform}:${bm.name}`) ??
            [];
          return {
            ...bm,
            avgEng: vals.length ? Math.round(average(vals)) : null,
          };
        }),
      recentLibrary: [...activeLibrary]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 6),
      recentEpisodes,
      topSpend: [...data.spend.byCapability]
        .sort((a, b) => b.usd - a.usd)
        .slice(0, 4),
    };
  }, [data]);

  const platformChartOption = useMemo<EChartsCoreOption | null>(() => {
    if (!stats?.platformStats.length) return null;
    const rows = stats.platformStats;
    return {
      animationDuration: 400,
      grid: { left: 40, right: 48, top: 30, bottom: 26, containLabel: false },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 8,
        itemGap: 14,
        textStyle: { color: "#6e6e73", fontSize: 11 },
      },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: "rgba(15,23,42,0.035)" } },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          const idx = (list[0] as { dataIndex?: number } | undefined)?.dataIndex ?? 0;
          const row = rows[idx];
          if (!row) return "";
          return `<div style="font-weight:600;margin-bottom:4px;display:flex;align-items:center;gap:6px">
            <i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${platformColor(row.platform)}"></i>
            ${escapeTooltipHtml(row.label)}
          </div>
          <div style="display:flex;justify-content:space-between;gap:16px;line-height:1.6"><span style="color:#6e6e73">已采集作品</span><b>${row.count} 条</b></div>
          <div style="display:flex;justify-content:space-between;gap:16px;line-height:1.6"><span style="color:#6e6e73">平均互动</span><b>${formatNumber(row.avgEngagement)}</b></div>
          <div style="display:flex;justify-content:space-between;gap:16px;line-height:1.6"><span style="color:#6e6e73">平均点赞</span><b>${formatNumber(row.avgLikes)}</b></div>
          <div style="margin-top:3px;padding-top:3px;border-top:1px solid rgba(15,23,42,0.07);font-size:11px;color:#86868b">${row.benchmarks} 个对标 · ${row.recommendations} 条今日推荐</div>`;
        },
      },
      xAxis: {
        type: "category",
        data: rows.map((r) => r.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#52525b", fontSize: 11.5 },
      },
      yAxis: [
        {
          type: "value",
          min: 0,
          splitNumber: 3,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { lineStyle: { color: "rgba(15,23,42,0.06)", type: "dashed" } },
          axisLabel: { color: "#86868b", fontSize: 10.5 },
        },
        {
          type: "value",
          min: 0,
          splitNumber: 3,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: {
            color: "#86868b",
            fontSize: 10.5,
            formatter: (v: number) => formatNumber(v),
          },
        },
      ],
      series: [
        {
          name: "采集作品",
          type: "bar",
          barMaxWidth: 34,
          data: rows.map((r) => ({
            value: r.count,
            itemStyle: {
              color: hexToRgba(platformColor(r.platform), 0.86),
              borderRadius: [6, 6, 0, 0],
            },
          })),
        },
        {
          name: "平均互动",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.3,
          symbol: "circle",
          symbolSize: 7,
          lineStyle: { width: 2.2, color: "#0071e3" },
          itemStyle: { color: "#0071e3", borderColor: "#ffffff", borderWidth: 2 },
          data: rows.map((r) => r.avgEngagement),
        },
      ],
    };
  }, [stats]);

  const funnelChartOption = useMemo<EChartsCoreOption | null>(() => {
    if (!stats) return null;
    const stages = stats.funnelStages;
    const maxVal = Math.max(1, ...stages.map((s) => s.value));
    return {
      animationDuration: 380,
      grid: { left: 74, right: 38, top: 8, bottom: 8, containLabel: false },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "item",
        formatter: (params: unknown) => {
          const item = params as { name?: string; value?: number };
          return `<b>${escapeTooltipHtml(item.name ?? "")}</b>：${item.value ?? 0} 条`;
        },
      },
      xAxis: {
        type: "value",
        min: 0,
        max: maxVal,
        show: false,
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: stages.map((s) => s.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#52525b", fontSize: 12, fontWeight: 500 },
      },
      series: [
        {
          type: "bar",
          barWidth: 16,
          showBackground: true,
          backgroundStyle: { color: "#f1f3f6", borderRadius: 999 },
          label: {
            show: true,
            position: "right",
            distance: 8,
            color: "#1d1d1f",
            fontSize: 12.5,
            fontWeight: 600,
          },
          data: stages.map((s) => ({
            name: s.label,
            value: s.value,
            itemStyle: {
              color: s.color,
              borderRadius: 999,
            },
          })),
        },
      ],
    };
  }, [stats]);

  const trendChartOption = useMemo<EChartsCoreOption | null>(() => {
    if (!stats?.hasTrendData) return null;
    const rows = stats.dailyTrend;
    return {
      animationDuration: 400,
      grid: { left: 32, right: 44, top: 28, bottom: 24, containLabel: false },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 8,
        itemGap: 12,
        textStyle: { color: "#6e6e73", fontSize: 10.5 },
      },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "axis",
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          const idx = (list[0] as { dataIndex?: number } | undefined)?.dataIndex ?? 0;
          const r = rows[idx];
          if (!r) return "";
          return `<div style="font-weight:600;margin-bottom:3px">${escapeTooltipHtml(r.day)}</div>
            <div style="display:flex;justify-content:space-between;gap:14px;line-height:1.6"><span style="color:#6e6e73">作品数</span><b>${r.count} 条</b></div>
            <div style="display:flex;justify-content:space-between;gap:14px;line-height:1.6"><span style="color:#6e6e73">日均互动</span><b>${formatNumber(r.avgEng)}</b></div>`;
        },
      },
      xAxis: {
        type: "category",
        data: rows.map((r) => r.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#86868b", fontSize: 10, interval: 2 },
      },
      yAxis: [
        {
          type: "value",
          min: 0,
          minInterval: 1,
          splitNumber: 3,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { lineStyle: { color: "rgba(15,23,42,0.06)", type: "dashed" } },
          axisLabel: { color: "#86868b", fontSize: 10 },
        },
        {
          type: "value",
          min: 0,
          splitNumber: 3,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: {
            color: "#86868b",
            fontSize: 10,
            formatter: (v: number) => formatNumber(v),
          },
        },
      ],
      series: [
        {
          name: "入库作品",
          type: "bar",
          barMaxWidth: 14,
          itemStyle: { color: "rgba(123, 92, 255, 0.35)", borderRadius: [4, 4, 0, 0] },
          data: rows.map((r) => r.count),
        },
        {
          name: "日均互动",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.32,
          showSymbol: false,
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { width: 2.1, color: "#0071e3" },
          itemStyle: { color: "#0071e3", borderColor: "#fff", borderWidth: 1.5 },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: "rgba(0, 113, 227, 0.18)" },
                { offset: 1, color: "rgba(0, 113, 227, 0.01)" },
              ],
            },
          },
          data: rows.map((r) => r.avgEng),
        },
      ],
    };
  }, [stats]);

  const formatPieOption = useMemo<EChartsCoreOption | null>(() => {
    if (!stats?.formatSplit.length) return null;
    const total = stats.formatSplit.reduce((sum, s) => sum + s.count, 0);
    return {
      animationDuration: 360,
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "item",
        formatter: (params: unknown) => {
          const item = params as { name?: string; value?: number; percent?: number };
          const found = stats.formatSplit.find((s) => s.name === item.name);
          return `<div style="font-weight:600;margin-bottom:2px">${escapeTooltipHtml(item.name ?? "")}</div>
            <div>数量：<b>${item.value ?? 0} 条</b>（${item.percent ?? 0}%）</div>
            ${found ? `<div>均互动：<b>${formatNumber(found.avgEng)}</b></div>` : ""}`;
        },
      },
      series: [
        {
          type: "pie",
          radius: ["56%", "80%"],
          center: ["50%", "50%"],
          avoidLabelOverlap: false,
          itemStyle: { borderColor: "#ffffff", borderWidth: 2, borderRadius: 4 },
          label: {
            show: true,
            position: "center",
            formatter: `{num|${total}}\n{sub|作品总计}`,
            rich: {
              num: { fontSize: 18, fontWeight: 700, color: "#1d1d1f", lineHeight: 22 },
              sub: { fontSize: 10, color: "#86868b", lineHeight: 14 },
            },
          },
          data: stats.formatSplit.map((s) => ({
            name: s.name,
            value: s.count,
            itemStyle: { color: s.color },
          })),
        },
      ],
    };
  }, [stats]);

  if (!current) {
    return (
      <EmptyState
        title="先创建一个创作画像"
        description="画像用来隔离对标账号、推荐和内容库。"
      />
    );
  }

  const hotPosts =
    stats && hotRange === "7d" && stats.hotPosts7d.length
      ? stats.hotPosts7d
      : (stats?.hotPostsAll ?? []);
  const recToLibRate =
    data && data.recommendations.length > 0
      ? Math.round(((stats?.recSavedCount ?? 0) / data.recommendations.length) * 100)
      : null;
  const libActiveRate =
    stats && stats.activeLibrary.length > 0
      ? Math.round(
          ((stats.scriptingCount + stats.usedCount) / stats.activeLibrary.length) * 100,
        )
      : null;

  return (
    <div className="workspace overview-dashboard">
      <Notice message={error} error onClose={() => setError("")} />
      <div className="dashboard-toolbar">
        <div>
          <span className="workspace-context-label">当前画像</span>
          <strong>{current.name}</strong>
          <small>
            {current.vertical || "未设置赛道"}
            {stats?.latestSync ? ` · 最近同步 ${formatDate(stats.latestSync)}` : ""}
          </small>
        </div>
        <div className="dashboard-toolbar-actions">
          <Button size="sm" variant="ghost" onClick={() => onNavigate("intel")}>
            <SparkleIcon size={14} weight="duotone" />
            每日情报
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onNavigate("agent")}>
            <LightbulbIcon size={14} weight="duotone" />
            Agent 洞察
          </Button>
          <Button
            size="sm"
            onClick={() => setRefresh((value) => value + 1)}
            disabled={loading}
          >
            <ArrowsClockwiseIcon size={15} className={loading ? "is-spinning" : ""} />
            刷新快照
          </Button>
        </div>
      </div>

      {loading && !data ? (
        <LoadingGrid />
      ) : stats && data ? (
        <>
          <MetricStrip
            items={[
              {
                label: "今日推荐",
                value: data.recommendations.length,
                note: data.recommendations.length
                  ? `${stats.recNewCount} 待看 · ${stats.recSavedCount} 已收藏`
                  : data.day || "尚未采集",
              },
              {
                label: "跟踪对标",
                value: stats.activeBenchmarks.length,
                note: `${new Set(stats.activeBenchmarks.map((item) => item.platform)).size} 个平台`,
              },
              {
                label: "已采集作品",
                value: data.posts.length,
                note: stats.recent7dCount
                  ? `近 7 天 +${stats.recent7dCount} 条`
                  : "已入库对标内容",
              },
              {
                label: "内容库稿件",
                value: stats.activeLibrary.length,
                note: `${stats.scriptingCount} 创作中 · ${stats.usedCount} 已使用`,
              },
              {
                label: "今日数据花费",
                value: formatMoney(data.spend.totalUsd),
                note: `${stats.totalCalls} 次 API 调用`,
              },
            ]}
          />

          <div className="dashboard-grid-12">
            {/* Row 1: Platform Assets & Engagement (8) + Full Creation Funnel (4) */}
            <Panel
              className="dash-col-8"
              title="各平台内容资产与互动对比"
              note="柱状为已采集作品数（左轴），折线为平均互动量（右轴）"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("benchmarks")}>
                  对标账号 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {platformChartOption ? (
                <div className="dash-chart-box" style={{ height: 220 }}>
                  <EChart option={platformChartOption} ariaLabel="各平台内容资产与互动对比" />
                </div>
              ) : (
                <p className="dashboard-empty">还没有采集作品，先去添加对标账号。</p>
              )}
              {stats.platformStats.length ? (
                <div className="dashboard-mini-stats">
                  {stats.platformStats.slice(0, 4).map((row) => (
                    <div key={row.platform}>
                      <span>
                        <PlatformLogo platform={row.platform} />
                        {row.label}
                      </span>
                      <b>{formatNumber(row.avgLikes)}</b>
                      <small>
                        均赞 · {row.benchmarks} 对标 · {row.recommendations} 推荐
                      </small>
                    </div>
                  ))}
                </div>
              ) : null}
            </Panel>

            <Panel
              className="dash-col-4"
              title="创作转化漏斗"
              note="从今日情报推荐到成稿发布的全链路"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("library")}>
                  内容库 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {funnelChartOption ? (
                <div className="dash-chart-box" style={{ height: 196 }}>
                  <EChart option={funnelChartOption} ariaLabel="创作转化漏斗" />
                </div>
              ) : null}
              <div className="dash-funnel-kpis">
                <div>
                  <small>推荐收藏率</small>
                  <b>{recToLibRate == null ? "–" : `${recToLibRate}%`}</b>
                </div>
                <div>
                  <small>稿件推进率</small>
                  <b>{libActiveRate == null ? "–" : `${libActiveRate}%`}</b>
                </div>
                <div>
                  <small>在链内容</small>
                  <b>{stats.activeLibrary.length}</b>
                </div>
              </div>
            </Panel>

            {/* Row 2: Top Viral Posts (7) + 14-Day Trend (5) */}
            <Panel
              className="dash-col-7"
              title="近期爆款内容 Top"
              note="按综合互动排序，点击任意作品直接打开拆解与洗稿"
              action={
                <FilterTabs
                  value={hotRange}
                  onChange={(next) => setHotRange(next as "7d" | "all")}
                  items={[
                    { id: "all", label: "全部" },
                    { id: "7d", label: `近 7 天 (${stats.hotPosts7d.length})` },
                  ]}
                />
              }
            >
              {hotPosts.length ? (
                <Table variant="embedded" compact>
                  <TableHeader>
                    <TableRow>
                      <TableHead>作品</TableHead>
                      <TableHead>平台</TableHead>
                      <TableHead align="right">点赞</TableHead>
                      <TableHead align="right">收藏</TableHead>
                      <TableHead align="right">总互动</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {hotPosts.map((post) => {
                      const totalEng = engagementOf(post.metrics);
                      return (
                        <TableRow
                          key={`${post.platform}:${post.postId}`}
                          clickable
                          onClick={() => setActivePost(post)}
                        >
                          <TableCell style={{ maxWidth: 280 }}>
                            <div className="dash-post-cell">
                              {post.coverUrl ? (
                                <Cover
                                  src={post.coverUrl}
                                  alt={post.title}
                                  className="dash-post-thumb"
                                />
                              ) : (
                                <span className="dash-post-thumb is-empty">
                                  <FireIcon size={14} weight="duotone" />
                                </span>
                              )}
                              <div className="dash-post-meta">
                                <strong title={post.title || post.text}>
                                  {post.title || post.text.slice(0, 40) || "未命名作品"}
                                </strong>
                                <small>
                                  {post.authorName || "未知作者"} ·{" "}
                                  {post.type === "video" ? "视频" : "图文"}
                                </small>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className="ui-platform-label">
                              <PlatformLogo platform={post.platform} />
                              {PLATFORM_LABELS[post.platform] ?? post.platform}
                            </span>
                          </TableCell>
                          <TableCell align="right">{formatNumber(post.metrics.likes)}</TableCell>
                          <TableCell align="right">
                            {formatNumber(post.metrics.favorites)}
                          </TableCell>
                          <TableCell align="right">
                            <b>{formatNumber(totalEng)}</b>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              ) : (
                <p className="dashboard-empty">暂无已采集的作品，去「每日情报」或「对标账号」拉取数据。</p>
              )}
            </Panel>

            <Panel
              className="dash-col-5"
              title="近 14 天采集与热度走势"
              note="对比每日对标发文量与日均互动，判断赛道活跃窗口"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("intel")}>
                  看情报 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {trendChartOption ? (
                <div className="dash-chart-box" style={{ height: 248 }}>
                  <EChart option={trendChartOption} ariaLabel="近 14 天采集与热度走势" />
                </div>
              ) : (
                <p className="dashboard-empty">近 14 天暂无入库作品记录，同步对标账号后自动生成趋势。</p>
              )}
            </Panel>

            {/* Row 3: Hot Topics & Format Split (6) + AI Insights (6) */}
            <Panel
              className="dash-col-6"
              title="内容形式与高频话题"
              note="统计已采集作品的视频/图文占比及高频标签均赞"
            >
              {stats.formatSplit.length || stats.topTags.length ? (
                <div className="dash-format-topics">
                  <div className="dash-donut-col">
                    {formatPieOption ? (
                      <div style={{ width: 150, height: 150 }}>
                        <EChart option={formatPieOption} ariaLabel="内容形式占比" />
                      </div>
                    ) : null}
                    <div className="dash-donut-legend">
                      {stats.formatSplit.map((s) => (
                        <div key={s.name}>
                          <i style={{ background: s.color }} />
                          <span>{s.name}</span>
                          <b>{s.count}</b>
                          <small>均互动 {formatNumber(s.avgEng)}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="dash-tags-col">
                    <div className="dash-tags-head">
                      <HashIcon size={13} weight="bold" />
                      <span>热门话题 Top {stats.topTags.length}</span>
                    </div>
                    {stats.topTags.length ? (
                      <div className="dash-tag-cloud">
                        {stats.topTags.map((t) => (
                          <span
                            key={t.tag}
                            className="dash-topic-pill"
                            title={`出现 ${t.count} 次 · 平均点赞 ${formatNumber(t.avgLikes)}`}
                          >
                            <b>#{t.tag}</b>
                            <small>
                              {t.count} · 均赞 {formatNumber(t.avgLikes)}
                            </small>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="dashboard-empty" style={{ padding: "8px 0" }}>
                        当前作品暂未提取到话题标签。
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="dashboard-empty">采集作品后将自动聚合内容形式与高频话题。</p>
              )}
            </Panel>

            <Panel
              className="dash-col-6"
              title="创作洞察沉淀"
              note="由 Agent 与日常复盘提炼出的赛道规律"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("agent")}>
                  让 Agent 总结 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {data.insights.length ? (
                <div className="dash-insight-list">
                  {data.insights.map((ins) => (
                    <div key={ins.id} className="dash-insight-item">
                      <div className="dash-insight-head">
                        <Badge variant="secondary">
                          {INSIGHT_KIND_LABELS[ins.kind] ?? (ins.kind || "洞察")}
                        </Badge>
                        {ins.confidence != null ? (
                          <small>
                            置信度 {Math.round(ins.confidence <= 1 ? ins.confidence * 100 : ins.confidence)}%
                          </small>
                        ) : null}
                        <time>{formatDate(ins.lastSeenAt || ins.createdAt)}</time>
                      </div>
                      <p>{ins.statement}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="dash-insight-empty">
                  <LightbulbIcon size={24} weight="duotone" />
                  <p>还没有沉淀的创作洞察。在 Agent 情报台分析近期爆款后，可自动提炼并保存可复用规律。</p>
                  <Button size="sm" onClick={() => onNavigate("agent")}>
                    前往 Agent 情报台
                  </Button>
                </div>
              )}
            </Panel>

            {/* Row 4: Top Benchmark Accounts (7) + Activity & Services (5) */}
            <Panel
              className="dash-col-7"
              title="对标账号 Top"
              note="按粉丝体量排序，含已采作品平均互动"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("benchmarks")}>
                  管理账号 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {stats.topBenchmarks.length ? (
                <Table variant="embedded" compact className="dashboard-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>账号</TableHead>
                      <TableHead>平台</TableHead>
                      <TableHead align="right">粉丝</TableHead>
                      <TableHead align="right">作品</TableHead>
                      <TableHead align="right">均互动</TableHead>
                      <TableHead align="right">最近同步</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stats.topBenchmarks.map((benchmark) => (
                      <TableRow key={benchmark.id}>
                        <TableCell>
                          <strong>{benchmark.name}</strong>
                          {benchmark.tier ? (
                            <small className="dashboard-table-sub">{benchmark.tier}</small>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <span className="ui-platform-label">
                            <PlatformLogo platform={benchmark.platform} />
                            {PLATFORM_LABELS[benchmark.platform] ?? benchmark.platform}
                          </span>
                        </TableCell>
                        <TableCell align="right">{formatNumber(benchmark.followers)}</TableCell>
                        <TableCell align="right">{benchmark.postCount}</TableCell>
                        <TableCell align="right">
                          {benchmark.avgEng != null ? formatNumber(benchmark.avgEng) : "–"}
                        </TableCell>
                        <TableCell align="right" className="ui-muted">
                          {formatDate(benchmark.lastPostsAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className="dashboard-empty">还没有跟踪中的对标账号。</p>
              )}
            </Panel>

            <Panel
              className="dash-col-5"
              title="创作动态与服务状态"
              note="快速切换内容库改动与发布中心排期"
              action={
                <FilterTabs
                  value={activityTab}
                  onChange={(next) => setActivityTab(next as "library" | "publish")}
                  items={[
                    { id: "library", label: "内容库" },
                    { id: "publish", label: "发布排期" },
                  ]}
                />
              }
            >
              {activityTab === "library" ? (
                stats.recentLibrary.length ? (
                  <div className="dashboard-activity-list">
                    {stats.recentLibrary.map((item) => (
                      <button key={item.id} onClick={() => onNavigate("library")}>
                        <span className={"stage-dot stage-" + item.status} />
                        <span>
                          <strong>{item.title || "未命名内容"}</strong>
                          <small>
                            {stageLabel(item.status)} ·{" "}
                            {item.folderId
                              ? (data.folders.find((f) => f.id === item.folderId)?.name ??
                                "文件夹")
                              : "未分组"}{" "}
                            · r{item.revision}
                          </small>
                        </span>
                        <time>{formatDate(item.updatedAt)}</time>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="dashboard-empty">内容库还没有稿件。</p>
                )
              ) : stats.recentEpisodes.length ? (
                <div className="dashboard-activity-list">
                  {stats.recentEpisodes.map((ep) => {
                    const badge = episodeStage(ep);
                    const dateLabel = ep.schedule || ep.publishAt || ep.createdAt;
                    return (
                      <button
                        key={ep.id}
                        onClick={() =>
                          navigate(`/publishing?view=${encodeURIComponent(`#/ep/${ep.id}`)}`)
                        }
                      >
                        <CalendarDotsIcon size={15} className="shrink-0 text-muted-foreground" />
                        <span>
                          <strong>{ep.name || ep.nick}</strong>
                          <small>
                            {ep.tasks.filter((t) => t.state !== "skipped").length} 个平台 ·{" "}
                            {dateLabel ? dateLabel.slice(0, 16).replace("T", " ") : "未排期"}
                          </small>
                        </span>
                        <StatusChip state={badge.state} label={badge.label} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="dashboard-empty">发布中心暂无排期作品。</p>
              )}

              <div className="dash-service-strip">
                <div className="dash-service-pills">
                  <span className={health?.dataxConfigured ? "is-ok" : ""}>
                    <DatabaseIcon size={13} />
                    DataXAPI
                    {health?.dataxConfigured ? (
                      <CheckCircleIcon size={12} weight="fill" />
                    ) : (
                      <CircleIcon size={12} />
                    )}
                  </span>
                  <span className={health?.agentConfigured ? "is-ok" : ""}>
                    <SparkleIcon size={13} />
                    Agent
                    {health?.agentConfigured ? (
                      <CheckCircleIcon size={12} weight="fill" />
                    ) : (
                      <CircleIcon size={12} />
                    )}
                  </span>
                  <button
                    type="button"
                    className="dash-spend-link"
                    onClick={() => onNavigate("archive")}
                    title={
                      stats.topSpend.length
                        ? stats.topSpend
                            .map((s) => `${s.capability}: ${formatMoney(s.usd)} (${s.calls}次)`)
                            .join("\n")
                        : "查看调用记录"
                    }
                  >
                    <CoinsIcon size={13} />
                    今日 {formatMoney(data.spend.totalUsd)} ({stats.totalCalls}次)
                  </button>
                </div>
              </div>
            </Panel>
          </div>
        </>
      ) : (
        <EmptyState
          title="没有可展示的数据"
          description="先添加对标账号，或更新一次每日情报。"
          action={<Button onClick={() => onNavigate("benchmarks")}>添加对标账号</Button>}
        />
      )}

      {activePost ? (
        <ContentDetail
          post={activePost}
          onClose={() => setActivePost(null)}
          onSaved={() => setRefresh((v) => v + 1)}
        />
      ) : null}
    </div>
  );
}
