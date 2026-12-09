import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Platform, Post } from "@maitian/shared";
import {
  ArrowsClockwiseIcon,
  BookmarkSimpleIcon,
  CheckSquareIcon,
  EyeSlashIcon,
  SparkleIcon,
  SquaresFourIcon,
  ListBulletsIcon,
} from "@phosphor-icons/react";
import { api, type RecommendationWithPost } from "../api";
import { usePersona } from "../state/persona";
import { Button, Select, PLATFORM_LABELS } from "../components/ui";
import { ContentTile } from "../components/ContentTile";
import { ContentDetail } from "../components/ContentDetail";
import { PlatformChip } from "../components/PublishUi";
import {
  EmptyState,
  FilterTabs,
  IconButton,
  LoadingGrid,
  Notice,
  Panel,
  SearchBox,
} from "../components/WorkspaceUi";

const DISCOVER_PLATFORMS: Platform[] = [
  "xiaohongshu",
  "douyin",
  "bilibili",
  "kuaishou",
  "channels",
  "youtube",
  "x",
  "instagram",
  "threads",
];

export function IntelPage({ demo = false }: { demo?: boolean }) {
  const { current } = usePersona();
  const [items, setItems] = useState<RecommendationWithPost[]>([]);
  const [days, setDays] = useState<string[]>([]);
  const [day, setDay] = useState("");
  const [displayDay, setDisplayDay] = useState("");
  const [platform, setPlatform] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("score");
  const [view, setView] = useState("grid");
  const [loading, setLoading] = useState(true);
  const [collecting, setCollecting] = useState(false);
  const [collectOpen, setCollectOpen] = useState(false);
  const [collectPlatforms, setCollectPlatforms] = useState<Platform[]>([
    "douyin",
    "xiaohongshu",
  ]);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [analyzingBatch, setAnalyzingBatch] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<RecommendationWithPost | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadVersion = useRef(0);
  const key = (post: Post) => post.platform + ":" + post.postId;
  const load = useCallback(async () => {
    if (!current) {
      setLoading(false);
      return;
    }
    const version = ++loadVersion.current;
    const result = await api.recommendations(current.id, day || undefined);
    if (version !== loadVersion.current) return;
    setItems(result.items);
    setDays(result.days);
    setDisplayDay(result.day);
  }, [current?.id, day]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void load()
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      ++loadVersion.current;
    };
  }, [load]);
  useEffect(() => {
    if (!current) return;
    let active = true;
    void api
      .schedule(current.id)
      .then((sched) => {
        if (active && sched.platforms.length) {
          setCollectPlatforms(sched.platforms);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [current?.id]);
  const collect = async (chosen?: Platform[]) => {
    if (!current) return;
    setCollecting(true);
    setError("");
    try {
      const targetPlatforms = chosen?.length ? chosen : collectPlatforms;
      const result = await api.discover(current.id, targetPlatforms);
      setCollectOpen(false);
      if (day) setDay("");
      else await load();
      const a = result.analyzed;
      const analyzeNote = a?.completedNow
        ? `，已解析 ${a.completedNow} 条`
        : a?.queued
          ? `，已自动排队解析 ${a.queued} 条`
          : "";
      setNotice(
        demo
          ? `本地演示内容已更新${analyzeNote}`
          : `已采集 ${result.collected} 条内容，生成 ${result.recommendations} 条推荐${analyzeNote}`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setCollecting(false);
    }
  };
  const runBatchAnalyze = async (ids?: number[]) => {
    if (!current) return;
    setAnalyzingBatch(true);
    setError("");
    try {
      const res = await api.analyzeRecommendationsBatch(current.id, {
        ...(ids?.length ? { ids } : { day: day || displayDay || undefined }),
      });
      await load();
      if (res.completedNow > 0) {
        setNotice(`已完成 ${res.completedNow} 条内容的 AI 解析（含图文多模态）`);
      } else if (res.queued > 0) {
        setNotice(`已将 ${res.queued} 条待解析内容加入后台队列（视频转写 + 图文多模态）`);
      } else {
        setNotice("当前内容均已解析或正在解析中");
      }
      if (ids?.length) {
        setSelectedIds([]);
        setSelectMode(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAnalyzingBatch(false);
    }
  };
  const toggleSelected = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };
  const batchIgnore = async () => {
    if (!selectedIds.length) return;
    setBusy("batch");
    setError("");
    try {
      const targetStatus = filter === "ignored" ? "new" : "ignored";
      await Promise.all(
        selectedIds.map((id) => api.setRecommendationStatus(id, targetStatus)),
      );
      const idSet = new Set(selectedIds);
      setItems((prev) =>
        prev.map((row) =>
          idSet.has(row.id) ? { ...row, status: targetStatus } : row,
        ),
      );
      setNotice(
        targetStatus === "ignored"
          ? `已批量忽略 ${selectedIds.length} 条推荐`
          : `已批量恢复 ${selectedIds.length} 条推荐`,
      );
      setSelectedIds([]);
      setSelectMode(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const batchSaveToLibrary = async () => {
    if (!current || !selectedIds.length) return;
    const targets = items.filter(
      (row) => selectedIds.includes(row.id) && row.post,
    );
    if (!targets.length) return;
    setBusy("batch");
    setError("");
    try {
      let ok = 0;
      for (const row of targets) {
        const post = row.post!;
        await api.saveLibrary({
          personaId: current.id,
          kind: "inspiration",
          status: "saved",
          title: post.title || post.text.slice(0, 60) || `${post.platform} 作品`,
          angle: row.reasons.join("；").slice(0, 400),
          notes: post.text || "",
          platform: post.platform,
          postId: post.postId,
          coverUrl: post.coverUrl || "",
        });
        await api.setRecommendationStatus(row.id, "saved");
        ok += 1;
      }
      const idSet = new Set(targets.map((row) => row.id));
      setItems((prev) =>
        prev.map((row) =>
          idSet.has(row.id) ? { ...row, status: "saved" } : row,
        ),
      );
      setNotice(`已批量加入内容库 ${ok} 条`);
      setSelectedIds([]);
      setSelectMode(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const ignore = async (item: RecommendationWithPost) => {
    setError("");
    try {
      const status = item.status === "ignored" ? "new" : "ignored";
      await api.setRecommendationStatus(item.id, status);
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status } : row)),
      );
      setNotice(status === "ignored" ? "已忽略，可在筛选中恢复" : "已恢复推荐");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const archive = async (item: RecommendationWithPost) => {
    if (!item.post) return;
    setBusy(key(item.post));
    setError("");
    try {
      await api.archiveMedia(item.platform, item.postId);
      setNotice("素材已保存到数据存档");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const visible = useMemo(
    () =>
      items
        .filter((item) => {
          if (!item.post) return false;
          if (filter === "ignored" && item.status !== "ignored") return false;
          if (filter === "saved" && item.status !== "saved") return false;
          if (filter === "seen" && item.status !== "seen") return false;
          if (filter === "all" && item.status === "ignored") return false;
          if (platform && item.platform !== platform) return false;
          return [item.post.title, item.post.authorName, item.post.text]
            .join(" ")
            .toLowerCase()
            .includes(query.toLowerCase());
        })
        .sort((a, b) =>
          sort === "score"
            ? b.score - a.score
            : sort === "likes"
              ? (b.post?.metrics.likes ?? 0) - (a.post?.metrics.likes ?? 0)
              : (b.post?.publishedAt ?? "").localeCompare(
                  a.post?.publishedAt ?? "",
                ),
        ),
    [items, filter, platform, query, sort],
  );
  const unanalyzedCount = useMemo(
    () =>
      items.filter(
        (item) =>
          item.post &&
          item.status !== "ignored" &&
          item.analysisStatus !== "done" &&
          item.analysisStatus !== "running",
      ).length,
    [items],
  );
  const hasRunningAnalysis = useMemo(
    () => items.some((item) => item.analysisStatus === "running"),
    [items],
  );
  useEffect(() => {
    if (!hasRunningAnalysis) return;
    const timer = window.setInterval(() => {
      void load().catch(() => undefined);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [hasRunningAnalysis, load]);

  if (!current)
    return (
      <EmptyState
        title="先创建一个创作画像"
        description="画像用于归档推荐内容和内容库。"
      />
    );
  return (
    <div className="workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <div className="workspace-toolbar">
        <div className="workspace-filters">
          <SearchBox value={query} onChange={setQuery} />
          <Select
            aria-label="筛选平台"
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
          >
            <option value="">全部平台</option>
            {[...new Set(items.map((item) => item.platform))].map((id) => (
              <option key={id} value={id}>
                {PLATFORM_LABELS[id]}
              </option>
            ))}
          </Select>
          <Select
            aria-label="推荐日期"
            value={day || displayDay}
            onChange={(e) => setDay(e.target.value)}
          >
            {days.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </div>
        <div className="ui-actions">
          {items.some((i) => i.status !== "ignored") ? (
            <Button
              size="sm"
              disabled={analyzingBatch || unanalyzedCount === 0}
              title="对今日全部未解析内容执行转写或图片多模态 AI 解析"
              onClick={() => void runBatchAnalyze()}
            >
              <SparkleIcon size={15} weight="duotone" />
              {analyzingBatch
                ? "解析中…"
                : hasRunningAnalysis && unanalyzedCount === 0
                  ? "后台解析中…"
                  : unanalyzedCount > 0
                    ? `解析全部 (${unanalyzedCount})`
                    : "已全部解析"}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={selectMode ? "primary" : "default"}
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds([]);
            }}
          >
            <CheckSquareIcon size={15} />
            {selectMode ? "退出批量" : "批量操作"}
          </Button>
          <Button
            variant="primary"
            disabled={collecting}
            onClick={() =>
              demo ? void collect() : setCollectOpen(true)
            }
          >
            <ArrowsClockwiseIcon
              size={16}
              className={collecting ? "is-spinning" : ""}
            />
            {collecting ? "采集中" : "更新情报"}
          </Button>
        </div>
      </div>
      {selectMode ? (
        <div
          className="workspace-subbar"
          style={{
            padding: "8px 14px",
            borderRadius: 12,
            background: "var(--accent-soft)",
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 550 }}>
            已选 {selectedIds.length} 条
          </span>
          <div className="ui-actions">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === visible.length
                    ? []
                    : visible.map((item) => item.id),
                )
              }
            >
              {selectedIds.length === visible.length ? "取消全选" : "全选当前"}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!selectedIds.length || analyzingBatch || busy === "batch"}
              onClick={() => void runBatchAnalyze(selectedIds)}
            >
              <SparkleIcon size={14} weight="duotone" /> 批量 AI 解析
            </Button>
            <Button
              size="sm"
              disabled={!selectedIds.length || busy === "batch"}
              onClick={() => void batchSaveToLibrary()}
            >
              <BookmarkSimpleIcon size={14} /> 批量入库
            </Button>
            <Button
              size="sm"
              disabled={!selectedIds.length || busy === "batch"}
              onClick={() => void batchIgnore()}
            >
              <EyeSlashIcon size={14} />
              {filter === "ignored" ? "批量恢复" : "批量忽略"}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="workspace-subbar">
        <FilterTabs
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setSelectedIds([]);
          }}
          items={[
            {
              id: "all",
              label: "推荐内容",
              count: items.filter((item) => item.status !== "ignored").length,
            },
            {
              id: "saved",
              label: "已入库",
              count: items.filter((item) => item.status === "saved").length,
            },
            {
              id: "seen",
              label: "已读",
              count: items.filter((item) => item.status === "seen").length,
            },
            {
              id: "ignored",
              label: "已忽略",
              count: items.filter((item) => item.status === "ignored").length,
            },
          ]}
        />
        <div className="ui-actions">
          <Select
            aria-label="内容排序"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="score">匹配优先</option>
            <option value="latest">最新发布</option>
            <option value="likes">点赞最多</option>
          </Select>
          <div className="ui-view-switch">
            <IconButton
              label="卡片视图"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
            >
              <SquaresFourIcon size={18} />
            </IconButton>
            <IconButton
              label="紧凑视图"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <ListBulletsIcon size={18} />
            </IconButton>
          </div>
        </div>
      </div>
      {loading ? (
        <LoadingGrid />
      ) : visible.length ? (
        <div className={"content-grid " + (view === "list" ? "is-list" : "")}>
          {visible.map((item) => (
            <div
              key={item.id}
              style={{
                position: "relative",
                outline:
                  selectMode && selectedIds.includes(item.id)
                    ? "2px solid var(--accent)"
                    : undefined,
                borderRadius: 16,
              }}
            >
              {selectMode ? (
                <button
                  type="button"
                  aria-label={selectedIds.includes(item.id) ? "取消选中" : "选中"}
                  onClick={() => toggleSelected(item.id)}
                  style={{
                    position: "absolute",
                    top: 10,
                    left: 10,
                    zIndex: 4,
                    width: 24,
                    height: 24,
                    borderRadius: 999,
                    border: "2px solid #fff",
                    background: selectedIds.includes(item.id)
                      ? "var(--accent)"
                      : "rgba(29,29,31,0.55)",
                    color: "#fff",
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {selectedIds.includes(item.id) ? "✓" : ""}
                </button>
              ) : null}
              <ContentTile
                post={item.post!}
                score={item.score}
                reasons={item.reasons}
                ignored={item.status === "ignored"}
                analysisStatus={item.analysisStatus}
                busy={busy === key(item.post!)}
                onOpen={() => {
                  if (selectMode) {
                    toggleSelected(item.id);
                    return;
                  }
                  setDetail(item);
                  if (item.status === "new") {
                    void api
                      .setRecommendationStatus(item.id, "seen")
                      .then(() => {
                        setItems((prev) =>
                          prev.map((row) =>
                            row.id === item.id ? { ...row, status: "seen" } : row,
                          ),
                        );
                      })
                      .catch(() => undefined);
                  }
                }}
                onIgnore={() => void ignore(item)}
                onArchive={() => void archive(item)}
              />
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          title={query ? "没有匹配的内容" : "暂无推荐内容"}
          description={
            query
              ? "换个关键词或调整筛选条件。"
              : "点击更新情报，按当前画像获取内容。"
          }
          action={
            !query ? (
              <Button onClick={() => void collect()} disabled={collecting}>
                获取推荐
              </Button>
            ) : undefined
          }
        />
      )}
      <div className="workspace-endnote">
        {visible.length} 条内容 · {displayDay || "尚未采集"}
        {demo ? " · 本地演示" : ""}
      </div>
      {detail?.post ? (
        <ContentDetail
          post={detail.post}
          reasons={detail.reasons}
          onClose={() => {
            setDetail(null);
            void load().catch(() => undefined);
          }}
          onSaved={() => {
            const targetId = detail.id;
            void api
              .setRecommendationStatus(targetId, "saved")
              .then(() => {
                setItems((prev) =>
                  prev.map((row) =>
                    row.id === targetId ? { ...row, status: "saved" } : row,
                  ),
                );
                setDetail((curr) =>
                  curr && curr.id === targetId
                    ? { ...curr, status: "saved" }
                    : curr,
                );
                setNotice("已加入内容库并标记为「已入库」");
              })
              .catch((reason: Error) => {
                setError(reason.message);
              });
          }}
        />
      ) : null}
      {collectOpen ? (
        <Panel
          title="选择采集平台"
          onClose={() => !collecting && setCollectOpen(false)}
        >
          <div style={{ display: "grid", gap: 14 }}>
            <div className="ops-chip-group">
              {DISCOVER_PLATFORMS.map((p) => (
                <PlatformChip
                  key={p}
                  platform={p}
                  label={PLATFORM_LABELS[p]}
                  selected={collectPlatforms.includes(p)}
                  onToggle={() =>
                    setCollectPlatforms((prev) =>
                      prev.includes(p)
                        ? prev.filter((item) => item !== p)
                        : [...prev, p],
                    )
                  }
                />
              ))}
            </div>
            <div className="ui-form-footer">
              <Button
                type="button"
                variant="ghost"
                disabled={collecting}
                onClick={() => setCollectPlatforms([...DISCOVER_PLATFORMS])}
              >
                全选
              </Button>
              <Button
                type="button"
                disabled={collecting}
                onClick={() => setCollectOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={collecting || collectPlatforms.length === 0}
                onClick={() => void collect(collectPlatforms)}
              >
                {collecting ? "采集中…" : `开始采集（${collectPlatforms.length} 平台）`}
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
