import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { LibraryFolder, LibraryItem, Platform, Post } from "@maitian/shared";
import { engagementOf } from "@maitian/shared";
import {
  ArrowsClockwiseIcon,
  ArrowRightIcon,
  ChartBarIcon,
  CheckCircleIcon,
  CircleIcon,
  CoinsIcon,
  DatabaseIcon,
  FolderIcon,
  SparkleIcon,
  TrendUpIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import {
  api,
  type BenchmarkWithAuthor,
  type Health,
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
  PLATFORM_COLORS,
} from "../components/ui";
import {
  EmptyState,
  LoadingGrid,
  MetricStrip,
  Notice,
} from "../components/WorkspaceUi";
import { stageLabel } from "../components/LibraryEditor";
import { PlatformLogo } from "../components/PlatformLogo";

type Spend = Awaited<ReturnType<typeof api.spend>>;
type Snapshot = {
  benchmarks: BenchmarkWithAuthor[];
  posts: Post[];
  recommendations: RecommendationWithPost[];
  library: LibraryItem[];
  folders: LibraryFolder[];
  spend: Spend;
  day: string;
};

function average(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function BarRow({
  label,
  value,
  max,
  note,
  color,
  format,
}: {
  label: string;
  value: number;
  max: number;
  note?: string;
  color?: string;
  format?: (value: number) => string;
}) {
  return (
    <div className="dashboard-bar-row">
      <div className="dashboard-bar-label">
        <span>{label}</span>
        {note ? <small>{note}</small> : null}
      </div>
      <div className="dashboard-bar-track">
        <i
          style={{
            width: Math.max(value > 0 ? 3 : 0, (value / Math.max(max, 1)) * 100) + "%",
            background: color,
          }}
        />
      </div>
      <b>{format ? format(value) : value.toLocaleString("zh-CN")}</b>
    </div>
  );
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
        <div>
          <h3>{title}</h3>
          {note ? <p>{note}</p> : null}
        </div>
        {action}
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
  const { current } = usePersona();
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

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
    ])
      .then(([benchmarks, posts, recommendations, library, folders, spend]) => {
        if (!active) return;
        setData({
          benchmarks: benchmarks.items,
          posts: posts.items,
          recommendations: recommendations.items,
          library: library.items,
          folders: folders.items,
          spend,
          day: recommendations.day,
        });
        setError("");
      })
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
    const activeBenchmarks = data.benchmarks.filter((item) => item.active);
    const activeLibrary = data.library.filter(
      (item) => item.status !== "archived",
    );
    const platforms = new Map<
      Platform,
      { posts: Post[]; benchmarks: number; recommendations: number }
    >();
    const ensure = (platform: Platform) => {
      if (!platforms.has(platform))
        platforms.set(platform, {
          posts: [],
          benchmarks: 0,
          recommendations: 0,
        });
      return platforms.get(platform)!;
    };
    for (const post of data.posts) ensure(post.platform).posts.push(post);
    for (const benchmark of activeBenchmarks)
      ensure(benchmark.platform).benchmarks += 1;
    for (const recommendation of data.recommendations)
      ensure(recommendation.platform).recommendations += 1;
    const platformStats = [...platforms.entries()]
      .map(([platform, value]) => ({
        platform,
        count: value.posts.length,
        benchmarks: value.benchmarks,
        recommendations: value.recommendations,
        avgLikes: average(
          value.posts
            .map((post) => post.metrics.likes ?? 0)
            .filter((value) => value > 0),
        ),
        avgEngagement: average(
          value.posts
            .map((post) => engagementOf(post.metrics))
            .filter((value) => value > 0),
        ),
      }))
      .sort((a, b) => b.count - a.count);
    const buckets = [
      { label: "90+", value: data.recommendations.filter((item) => item.score >= 90).length },
      { label: "75–89", value: data.recommendations.filter((item) => item.score >= 75 && item.score < 90).length },
      { label: "60–74", value: data.recommendations.filter((item) => item.score >= 60 && item.score < 75).length },
      { label: "<60", value: data.recommendations.filter((item) => item.score < 60).length },
    ];
    const statuses = ["saved", "scripting", "used"].map((status) => ({
      status,
      value: activeLibrary.filter((item) => item.status === status).length,
    }));
    const totalCalls = data.spend.byCapability.reduce(
      (sum, row) => sum + row.calls,
      0,
    );
    const latestSync = data.benchmarks
      .map((item) => item.lastPostsAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1);
    const latestLibrary = activeLibrary
      .map((item) => item.updatedAt)
      .sort()
      .at(-1);
    return {
      activeBenchmarks,
      activeLibrary,
      platformStats,
      buckets,
      statuses,
      totalCalls,
      latestSync,
      latestLibrary,
      topBenchmarks: [...activeBenchmarks]
        .sort((a, b) => (b.followers ?? 0) - (a.followers ?? 0))
        .slice(0, 6),
      recentLibrary: [...activeLibrary]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 7),
      topSpend: [...data.spend.byCapability]
        .sort((a, b) => b.usd - a.usd)
        .slice(0, 5),
    };
  }, [data]);

  if (!current)
    return (
      <EmptyState
        title="先创建一个创作画像"
        description="画像用来隔离对标账号、推荐和内容库。"
      />
    );

  const platformMax = stats
    ? Math.max(1, ...stats.platformStats.map((item) => item.count))
    : 1;
  const scoreMax = stats
    ? Math.max(1, ...stats.buckets.map((item) => item.value))
    : 1;
  const spendMax = stats
    ? Math.max(1, ...stats.topSpend.map((item) => item.usd))
    : 1;

  return (
    <div className="workspace overview-dashboard">
      <Notice message={error} error onClose={() => setError("")} />
      <div className="dashboard-toolbar">
        <div>
          <span className="workspace-context-label">当前画像</span>
          <strong>{current.name}</strong>
          <small>{current.vertical || "未设置赛道"}</small>
        </div>
        <Button
          size="sm"
          onClick={() => setRefresh((value) => value + 1)}
          disabled={loading}
        >
          <ArrowsClockwiseIcon size={15} className={loading ? "is-spinning" : ""} />
          刷新快照
        </Button>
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
                note: data.day || "尚未采集",
              },
              {
                label: "跟踪账号",
                value: stats.activeBenchmarks.length,
                note: new Set(stats.activeBenchmarks.map((item) => item.platform)).size + " 个平台",
              },
              {
                label: "采集作品",
                value: data.posts.length,
                note: "已入库的对标内容",
              },
              {
                label: "内容库稿件",
                value: stats.activeLibrary.length,
                note: stats.activeLibrary.filter((item) => item.status === "scripting").length + " 条创作中",
              },
              {
                label: "今日数据花费",
                value: formatMoney(data.spend.totalUsd),
                note: stats.totalCalls + " 次调用",
              },
            ]}
          />

          <div className="dashboard-grid">
            <Panel
              className="dashboard-span-2"
              title="内容资产分布"
              note="按平台看已采集作品、对标账号和今日推荐；条形长度为作品数量"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("benchmarks")}>
                  对标账号 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {stats.platformStats.length ? (
                <div className="dashboard-bars">
                  {stats.platformStats.map((row) => (
                    <BarRow
                      key={row.platform}
                      label={PLATFORM_LABELS[row.platform] ?? row.platform}
                      value={row.count}
                      max={platformMax}
                      color={PLATFORM_COLORS[row.platform]}
                      note={`${row.benchmarks} 个对标 · ${row.recommendations} 条推荐`}
                    />
                  ))}
                </div>
              ) : (
                <p className="dashboard-empty">还没有采集作品，先去添加对标账号。</p>
              )}
              <div className="dashboard-mini-stats">
                {stats.platformStats.slice(0, 4).map((row) => (
                  <div key={row.platform}>
                    <span><PlatformLogo platform={row.platform} />{PLATFORM_LABELS[row.platform]}</span>
                    <b>{formatNumber(Math.round(row.avgLikes))}</b>
                    <small>平均点赞</small>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel
              title="创作漏斗"
              note="内容库当前阶段，不计归档"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("library")}>
                  内容库 <ArrowRightIcon size={14} />
                </button>
              }
            >
              <div className="dashboard-funnel">
                {stats.statuses.map((row) => (
                  <div key={row.status}>
                    <div>
                      <span className={"stage-dot stage-" + row.status} />
                      {stageLabel(row.status)}
                      <b>{row.value}</b>
                    </div>
                    <div className="dashboard-bar-track">
                      <i
                        style={{
                          width:
                            (row.value /
                              Math.max(1, stats.activeLibrary.length)) *
                              100 +
                            "%",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="dashboard-funnel-foot">
                <strong>{stats.activeLibrary.length}</strong>
                <span>条内容在创作链路里</span>
              </div>
            </Panel>

            <Panel
              className="dashboard-span-2 dashboard-top-accounts"
              title="对标账号 Top"
              note="按粉丝体量排序；只展示当前跟踪中的账号"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("benchmarks")}>
                  管理账号 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {stats.topBenchmarks.length ? (
                <div className="ui-table-wrap">
                  <table className="ui-table dashboard-table">
                    <thead>
                      <tr>
                        <th>账号</th>
                        <th>平台</th>
                        <th>粉丝</th>
                        <th>已采集</th>
                        <th>最近同步</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.topBenchmarks.map((benchmark) => (
                        <tr key={benchmark.id}>
                          <td>
                            <strong>{benchmark.name}</strong>
                            <small className="dashboard-table-sub">{benchmark.tier}</small>
                          </td>
                          <td>
                            <span className="ui-platform-label">
                              <PlatformLogo platform={benchmark.platform} />
                              {PLATFORM_LABELS[benchmark.platform]}
                            </span>
                          </td>
                          <td>{formatNumber(benchmark.followers)}</td>
                          <td>{benchmark.postCount}</td>
                          <td className="ui-muted">{formatDate(benchmark.lastPostsAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="dashboard-empty">还没有跟踪中的对标账号。</p>
              )}
            </Panel>

            <Panel title="推荐质量分布" note={`${data.recommendations.length} 条候选的匹配分分组`}>
              <div className="dashboard-score-chart" aria-label="推荐分数分布">
                {stats.buckets.map((bucket) => (
                  <div key={bucket.label}>
                    <span>{bucket.value}</span>
                    <i style={{ height: (bucket.value / scoreMax) * 100 + "%" }} />
                    <small>{bucket.label}</small>
                  </div>
                ))}
              </div>
              <div className="dashboard-quality-foot">
                <SparkleIcon size={15} />
                <span>
                  最高分{" "}
                  <b>
                    {data.recommendations.length
                      ? Math.max(...data.recommendations.map((item) => item.score)).toFixed(1)
                      : "—"}
                  </b>
                </span>
              </div>
            </Panel>

            <Panel
              title="数据服务与花费"
              note="DataXAPI 按能力统计；费用为全部画像共享"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("archive")}>
                  调用记录 <ArrowRightIcon size={14} />
                </button>
              }
            >
              <div className="dashboard-service-status">
                <div>
                  <DatabaseIcon size={16} />
                  <span>DataXAPI</span>
                  <b>{health?.dataxConfigured ? "已配置" : "未配置"}</b>
                  {health?.dataxConfigured ? <CheckCircleIcon size={14} /> : <CircleIcon size={14} />}
                </div>
                <div>
                  <SparkleIcon size={16} />
                  <span>Agent</span>
                  <b>{health?.agentConfigured ? "已配置" : "未配置"}</b>
                  {health?.agentConfigured ? <CheckCircleIcon size={14} /> : <CircleIcon size={14} />}
                </div>
              </div>
              {stats.topSpend.length ? (
                <div className="dashboard-bars dashboard-spend-bars">
                  {stats.topSpend.map((row) => (
                    <BarRow
                      key={row.capability}
                      label={row.capability}
                      value={Number(row.usd.toFixed(4))}
                      max={spendMax}
                      note={`${row.calls} 次`}
                      color="#7b5cff"
                      format={formatMoney}
                    />
                  ))}
                </div>
              ) : (
                <p className="dashboard-empty">今天还没有数据调用。</p>
              )}
              <div className="dashboard-spend-total">
                <CoinsIcon size={16} />
                今日合计 <strong>{formatMoney(data.spend.totalUsd)}</strong>
              </div>
            </Panel>

            <Panel
              className="dashboard-span-2"
              title="最近更新"
              note="内容库最近改动的稿件，不含归档"
              action={
                <button className="ui-text-button" onClick={() => onNavigate("library")}>
                  打开内容库 <ArrowRightIcon size={14} />
                </button>
              }
            >
              {stats.recentLibrary.length ? (
                <div className="dashboard-activity-list">
                  {stats.recentLibrary.map((item) => (
                    <button key={item.id} onClick={() => onNavigate("library")}>
                      <span className={"stage-dot stage-" + item.status} />
                      <span>
                        <strong>{item.title || "未命名内容"}</strong>
                        <small>
                          {stageLabel(item.status)} ·{" "}
                          {item.folderId
                            ? data.folders.find((folder) => folder.id === item.folderId)?.name ?? "文件夹"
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
              )}
            </Panel>

            <Panel
              className="dashboard-span-3"
              title="数据新鲜度"
              note="看清楚哪些数据是今天的，哪些已经过期"
            >
              <div className="dashboard-freshness">
                <div>
                  <TrendUpIcon size={16} />
                  <span>今日推荐</span>
                  <b>{data.day || "尚未采集"}</b>
                </div>
                <div>
                  <UsersThreeIcon size={16} />
                  <span>对标最近同步</span>
                  <b>{formatDate(stats.latestSync)}</b>
                </div>
                <div>
                  <FolderIcon size={16} />
                  <span>内容库最近改动</span>
                  <b>{formatDate(stats.latestLibrary)}</b>
                </div>
                <div>
                  <ChartBarIcon size={16} />
                  <span>已采集作品</span>
                  <b>{data.posts.length} 条</b>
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
    </div>
  );
}
