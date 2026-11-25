import { useEffect, useState } from "react";
import type { Health, RecommendationWithPost } from "../api";
import { api, type BenchmarkWithAuthor, type DataXCall } from "../api";
import type { Post } from "@maitian/shared";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import { Cover } from "../components/Cover";
import { PlatformLogo } from "../components/PlatformLogo";
import {
  Badge,
  Button,
  Card,
  Empty,
  PageHead,
  PLATFORM_LABELS,
  Stat,
  formatDate,
  formatMoney,
  formatNumber,
} from "../components/ui";

export function OverviewPage({
  health,
  onNavigate,
}: {
  health: Health | null;
  onNavigate: (page: Page) => void;
}) {
  const { current } = usePersona();
  const [benchmarks, setBenchmarks] = useState<BenchmarkWithAuthor[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [recommendations, setRecommendations] = useState<RecommendationWithPost[]>([]);
  const [calls, setCalls] = useState<DataXCall[]>([]);
  const [spend, setSpend] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!current) {
      setBenchmarks([]);
      setPosts([]);
      setRecommendations([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      api.benchmarks(current.id),
      api.posts(current.id, { limit: 8 }),
      api.recommendations(current.id),
      api.calls({ limit: 5 }),
      api.spend(),
    ])
      .then(([benchmarkResult, postResult, recommendationResult, callResult, spendResult]) => {
        if (cancelled) return;
        setBenchmarks(benchmarkResult.items);
        setPosts(postResult.items);
        setRecommendations(recommendationResult.items);
        setCalls(callResult.items);
        setSpend(spendResult.totalUsd);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [current]);

  const recentPosts = (
    recommendations.length
      ? recommendations.map((item) => item.post).filter((post): post is Post => Boolean(post))
      : posts
  ).slice(0, 8);

  return (
    <>
      <PageHead
        title={current ? `${current.name} · 总览` : "总览"}
        description={
          current
            ? current.positioning || "先完善画像定位、关键词和对标账号，推荐和复盘会更准确。"
            : "创建一个画像，把小红书/抖音账号归到它下面，再添加对标账号。"
        }
        actions={
          <>
            <Button size="sm" onClick={() => onNavigate("benchmarks")}>
              管理对标
            </Button>
            <Button size="sm" variant="primary" onClick={() => onNavigate("agent")}>
              问 Agent
            </Button>
          </>
        }
      />

      {error ? <div className="error-box">{error}</div> : null}

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <Card>
          <Stat value={benchmarks.length} label="对标账号" caption="已归档到当前画像" />
        </Card>
        <Card>
          <Stat value={recommendations.length} label="今日推荐" caption="来自关键词/对标/热榜" />
        </Card>
        <Card>
          <Stat value={formatMoney(spend)} label={health?.demo ? "示例 DataX 花费" : "今日 DataX 花费"} caption={health?.demo ? "示例账单，不产生实际费用" : "所有画像合计"} />
        </Card>
        <Card>
          <Stat
            value={health?.demo ? "本地演示" : health?.dataxConfigured ? "已连接" : "未配置"}
            label="DataXAPI"
            caption={health?.demo ? "Agent 使用本地示例" : health?.agentConfigured ? "Agent 已就绪" : "Agent 未配置"}
          />
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="最近情报" note={recentPosts.length ? `${recentPosts.length} 条` : "还没有采集"}>
          {recentPosts.length === 0 ? (
            <Empty>
              {current ? "还没有推荐。去「每日情报」采集今日爆款。" : "先创建画像。"}
            </Empty>
          ) : (
            recentPosts.map((post) => (
              <div className="post-row" key={`${post.platform}:${post.postId}`}>
                <Cover src={post.coverUrl} />
                <div style={{ minWidth: 0 }}>
                  <div className="post-title">{post.title || post.text.slice(0, 60)}</div>
                  <div className="post-meta">
                    <PlatformLogo platform={post.platform} />
                    <span>{PLATFORM_LABELS[post.platform] ?? post.platform}</span>
                    <span>{post.authorName}</span>
                    <span>赞 {formatNumber(post.metrics.likes)}</span>
                    <span>评 {formatNumber(post.metrics.comments)}</span>
                    <span>藏 {formatNumber(post.metrics.favorites)}</span>
                    <span>{formatDate(post.publishedAt)}</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </Card>

        <Card title="最近 API 调用" note="全部存档">
          {calls.length === 0 ? (
            <Empty>还没有调用 DataXAPI。</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>能力</th>
                  <th>状态</th>
                  <th>费用</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((call) => (
                  <tr key={call.id}>
                    <td className="mono">{call.capability}</td>
                    <td>
                      <Badge tone={call.status === "ok" ? "good" : call.status === "error" ? "crit" : "warn"}>
                        {call.status}
                      </Badge>
                    </td>
                    <td>{formatMoney(call.amountUsd)}</td>
                    <td className="faint">{formatDate(call.startedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
