import { useEffect, useState } from "react";
import type { RecommendationWithPost } from "../api";
import { api } from "../api";
import { usePersona } from "../state/persona";
import { Cover } from "../components/Cover";
import { PlatformLogo } from "../components/PlatformLogo";
import {
  Badge,
  Button,
  Card,
  Empty,
  PageHead,
  PLATFORM_LABELS,
  formatDate,
  formatNumber,
} from "../components/ui";

export function IntelPage({ demo = false }: { demo?: boolean }) {
  const { current } = usePersona();
  const [items, setItems] = useState<RecommendationWithPost[]>([]);
  const [loading, setLoading] = useState(false);
  const [mediaBusy, setMediaBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = () => {
    if (!current) {
      setItems([]);
      return;
    }
    api
      .recommendations(current.id)
      .then((result) => setItems(result.items))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(load, [current]);

  const collect = async () => {
    if (!current) return;
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.discover(current.id, ["douyin", "xiaohongshu"]);
      setMessage(`采集 ${result.collected} 条，生成 ${result.recommendations} 条推荐（${result.sources.join("、")}）`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const save = async (item: RecommendationWithPost, kind: "inspiration" | "topic") => {
    if (!current || !item.post) return;
    try {
      await api.saveLibrary({
        personaId: current.id,
        kind,
        status: kind === "topic" ? "selected" : "saved",
        title: item.post.title,
        angle: "",
        notes: item.reasons.map((reason) => reason.label).join("；"),
        tags: [],
        platform: item.platform,
        postId: item.post.postId,
      });
      await api.setRecommendationStatus(item.id, "saved");
      setMessage(kind === "topic" ? "已加入选题库" : "已加入灵感库");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const ignore = async (item: RecommendationWithPost) => {
    await api.setRecommendationStatus(item.id, "ignored");
    setItems((prev) => prev.filter((row) => row.id !== item.id));
  };

  const archiveMedia = async (item: RecommendationWithPost) => {
    if (!item.post) return;
    setMediaBusy(item.id);
    setError(null);
    try {
      const asset = await api.archiveMedia(item.platform, item.post.postId);
      setMessage(`素材已存档：${asset.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMediaBusy(null);
    }
  };

  if (!current) {
    return (
      <>
        <PageHead title="每日情报" description="先创建画像，再采集适合该赛道的爆款内容。" />
        <Card>
          <Empty>还没有画像。</Empty>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="每日情报"
        description="按当前画像的定位、关键词和目标体量，从对标账号、抖音低粉爆款榜、小红书热门里挑选内容，并给出推荐理由。"
        actions={
          <Button variant="primary" size="sm" onClick={() => void collect()} disabled={loading}>
            {loading ? "采集中…" : "采集今日爆款"}
          </Button>
        }
      />
      {error ? <div className="error-box">{error}</div> : null}
      {message ? <div className="info-box">{message}</div> : null}
      <div className="info-box" style={{ background: "rgba(0,0,0,.04)", color: "var(--t2)" }}>
        {demo ? "演示模式使用本地样例，采集、存档和 Agent 对话均不产生费用。" : "采集会调用 DataXAPI：抖音低粉爆款榜约 $0.002，小红书热门约 $0.04；所有响应和媒体都会存档。"}
      </div>

      {items.length === 0 ? (
        <Card>
          <Empty>
            今天还没有推荐。点右上角「采集今日爆款」，或先去「对标账号」添加几个账号。
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-2">
          {items.map((item) => {
            const post = item.post;
            if (!post) return null;
            return (
              <Card key={item.id}>
                <div className="row" style={{ alignItems: "flex-start", gap: 12 }}>
                  <Cover src={post.coverUrl} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row wrap" style={{ marginBottom: 4 }}>
                      <PlatformLogo platform={post.platform} />
                      <Badge>{PLATFORM_LABELS[post.platform] ?? post.platform}</Badge>
                      <Badge tone="info">匹配 {Math.round(item.score)}</Badge>
                      <span className="faint" style={{ marginLeft: "auto", fontSize: 11.5 }}>
                        {formatDate(post.publishedAt)}
                      </span>
                    </div>
                    <div className="post-title" style={{ fontSize: 14 }}>
                      {post.title || post.text.slice(0, 80)}
                    </div>
                    <div className="post-meta">
                      <span>{post.authorName}</span>
                      <span>赞 {formatNumber(post.metrics.likes)}</span>
                      <span>评 {formatNumber(post.metrics.comments)}</span>
                      <span>藏 {formatNumber(post.metrics.favorites)}</span>
                      {post.metrics.views != null ? <span>播放 {formatNumber(post.metrics.views)}</span> : null}
                    </div>
                  </div>
                </div>

                <div style={{ margin: "10px 0" }}>
                  {item.reasons.map((reason) => (
                    <div
                      key={reason.code}
                      style={{ display: "flex", gap: 6, fontSize: 12.5, color: "var(--t2)", marginBottom: 4 }}
                    >
                      <span style={{ color: "var(--accent)" }}>•</span>
                      <span>{reason.label}</span>
                    </div>
                  ))}
                </div>

                <div className="row wrap">
                  {post.url ? (
                    <Button size="sm" variant="ghost" onClick={() => window.open(post.url, "_blank")}>
                      打开原帖
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void archiveMedia(item)}
                    disabled={mediaBusy === item.id}
                  >
                    {mediaBusy === item.id ? "存档中…" : "存档素材"}
                  </Button>
                  <Button size="sm" onClick={() => void save(item, "inspiration")}>
                    收藏灵感
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void save(item, "topic")}>
                    加入选题
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void ignore(item)}>
                    不感兴趣
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
