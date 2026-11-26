import { useEffect, useState } from "react";
import type { LibraryItem, Post } from "@maitian/shared";
import {
  ArrowRightIcon,
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  CircleIcon,
} from "@phosphor-icons/react";
import {
  api,
  type Health,
  type BenchmarkWithAuthor,
  type RecommendationWithPost,
} from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import {
  Button,
  formatNumber,
  formatMoney,
  formatDate,
} from "../components/ui";
import { ContentTile } from "../components/ContentTile";
import { ContentDetail } from "../components/ContentDetail";
import {
  EmptyState,
  MetricStrip,
  Notice,
  LoadingGrid,
  IconButton,
} from "../components/WorkspaceUi";
import { LIBRARY_STAGES } from "../components/LibraryEditor";
import { PlatformLogo } from "../components/PlatformLogo";

export function OverviewPage({
  health,
  onNavigate,
}: {
  health: Health | null;
  onNavigate: (page: Page) => void;
}) {
  const { current } = usePersona();
  const [benchmarks, setBenchmarks] = useState<BenchmarkWithAuthor[]>([]),
    [recommendations, setRecommendations] = useState<RecommendationWithPost[]>(
      [],
    ),
    [library, setLibrary] = useState<LibraryItem[]>([]);
  const [spend, setSpend] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [detail, setDetail] = useState<RecommendationWithPost | null>(null),
    [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!current) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void Promise.all([
      api.benchmarks(current.id),
      api.recommendations(current.id),
      api.library(current.id),
      api.spend(),
    ])
      .then(([b, r, l, s]) => {
        if (!active) return;
        setBenchmarks(b.items);
        setRecommendations(r.items.filter((row) => row.status !== "ignored"));
        setLibrary(l.items);
        setSpend(s.totalUsd);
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
  const active = library.filter((item) => item.status !== "archived");
  const saved = new Set(
    library.map((item) => item.platform + ":" + item.postId),
  );
  const save = async (item: RecommendationWithPost) => {
    if (!current || !item.post) return;
    try {
      const record = await api.saveLibrary({
        personaId: current.id,
        title: item.post.title,
        platform: item.platform,
        postId: item.postId,
        notes: item.reasons.map((r) => r.label).join("；"),
      });
      setLibrary((prev) => [
        record,
        ...prev.filter((row) => row.id !== record.id),
      ]);
      await api.setRecommendationStatus(item.id, "saved");
      setNotice("已加入内容库");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return (
    <div className="workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <MetricStrip
        items={[
          {
            label: "推荐内容",
            value: recommendations.length,
            note: recommendations[0]?.day || "尚未采集",
          },
          { label: "内容收藏", value: active.length, note: "当前画像" },
          {
            label: "待创作",
            value: active.filter((item) =>
              ["selected", "scripting"].includes(item.status),
            ).length,
            note: "已计划与创作中",
          },
          {
            label: "跟踪账号",
            value: benchmarks.filter((item) => item.active).length,
            note:
              new Set(benchmarks.map((item) => item.platform)).size + " 个平台",
          },
        ]}
      />
      <div className="ui-section-title overview-section-heading">
        <h3>
          值得关注的内容 <span>{current?.name}</span>
        </h3>
        <div className="ui-actions">
          <IconButton
            label="刷新概览"
            onClick={() => setRefresh((value) => value + 1)}
          >
            <ArrowsClockwiseIcon size={17} />
          </IconButton>
          <button
            className="ui-text-button"
            onClick={() => onNavigate("intel")}
          >
            查看全部
            <ArrowRightIcon size={15} />
          </button>
        </div>
      </div>
      {loading ? (
        <LoadingGrid />
      ) : recommendations.length ? (
        <div className="content-grid overview-content-grid">
          {recommendations
            .slice(0, 8)
            .filter((item) => item.post)
            .map((item) => (
              <ContentTile
                key={item.id}
                post={item.post!}
                score={item.score}
                reasons={item.reasons}
                saved={saved.has(item.platform + ":" + item.postId)}
                onOpen={() => setDetail(item)}
                onSave={() => void save(item)}
              />
            ))}
        </div>
      ) : (
        <EmptyState
          title="开始收集当前画像的内容"
          description="添加对标账号，获取推荐，再把值得创作的内容存进内容库。"
          action={
            <Button variant="primary" onClick={() => onNavigate("benchmarks")}>
              添加对标账号
            </Button>
          }
        />
      )}
      <div className="overview-bottom-grid">
        <section className="workspace-section">
          <div className="ui-section-title">
            <h3>创作进度</h3>
            <button
              className="ui-text-button"
              onClick={() => onNavigate("library")}
            >
              内容库
              <ArrowRightIcon size={14} />
            </button>
          </div>
          <div className="overview-progress">
            {LIBRARY_STAGES.map((stage) => {
              const count = active.filter((item) =>
                stage.id === "saved"
                  ? ["saved", "inbox"].includes(item.status)
                  : item.status === stage.id,
              ).length;
              return (
                <button key={stage.id} onClick={() => onNavigate("library")}>
                  <span className={"stage-dot stage-" + stage.id} />
                  <span>{stage.label}</span>
                  <div>
                    <i
                      style={{
                        width:
                          (active.length
                            ? Math.max(3, (count / active.length) * 100)
                            : 0) + "%",
                      }}
                    />
                  </div>
                  <strong>{count}</strong>
                </button>
              );
            })}
          </div>
        </section>
        <section className="workspace-section">
          <div className="ui-section-title">
            <h3>跟踪账号</h3>
            <button
              className="ui-text-button"
              onClick={() => onNavigate("benchmarks")}
            >
              管理
              <ArrowRightIcon size={14} />
            </button>
          </div>
          {benchmarks.slice(0, 4).map((item) => (
            <button
              className="overview-account"
              key={item.id}
              onClick={() => onNavigate("benchmarks")}
            >
              <span className={"account-avatar tone-" + (item.id % 4)}>
                {item.name.slice(0, 1)}
              </span>
              <span>
                <strong>{item.name}</strong>
                <small>
                  <PlatformLogo platform={item.platform} />
                  {item.postCount} 条作品
                </small>
              </span>
              <b>{formatNumber(item.followers)}</b>
            </button>
          ))}
          {!benchmarks.length ? (
            <p className="ui-muted">暂未添加对标账号</p>
          ) : null}
        </section>
        <section className="workspace-section overview-service">
          <div className="ui-section-title">
            <h3>数据服务</h3>
            <button
              className="ui-text-button"
              onClick={() => onNavigate("archive")}
            >
              查看记录
              <ArrowRightIcon size={14} />
            </button>
          </div>
          <div>
            <span>DataXAPI</span>
            <b>
              {health?.dataxConfigured ? (
                <CheckCircleIcon size={14} />
              ) : (
                <CircleIcon size={14} />
              )}{" "}
              {health?.demo
                ? "本地演示"
                : health?.dataxConfigured
                  ? "已配置"
                  : "未配置"}
            </b>
          </div>
          <div>
            <span>Agent</span>
            <b>
              {health?.agentConfigured ? (
                <CheckCircleIcon size={14} />
              ) : (
                <CircleIcon size={14} />
              )}{" "}
              {health?.demo
                ? "演示回答"
                : health?.agentConfigured
                  ? "已配置"
                  : "未配置"}
            </b>
          </div>
          <div>
            <span>{health?.demo ? "示例账单" : "当日账单费用"}</span>
            <strong>{formatMoney(spend)}</strong>
          </div>
          <p>
            {health?.demo
              ? "本地样例不产生实际费用"
              : "费用统计包含全部画像，按数据服务账单记录。"}
          </p>
        </section>
      </div>
      {detail?.post ? (
        <ContentDetail
          post={detail.post}
          reasons={detail.reasons}
          onClose={() => setDetail(null)}
          onSaved={(item) =>
            setLibrary((prev) => [
              item,
              ...prev.filter((row) => row.id !== item.id),
            ])
          }
        />
      ) : null}
    </div>
  );
}
