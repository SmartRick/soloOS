import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Post } from "@maitian/shared";
import {
  ArrowsClockwiseIcon,
  SquaresFourIcon,
  ListBulletsIcon,
} from "@phosphor-icons/react";
import { api, type RecommendationWithPost } from "../api";
import { usePersona } from "../state/persona";
import { Button, Select, PLATFORM_LABELS } from "../components/ui";
import { ContentTile } from "../components/ContentTile";
import { ContentDetail } from "../components/ContentDetail";
import {
  EmptyState,
  FilterTabs,
  IconButton,
  LoadingGrid,
  Notice,
  SearchBox,
} from "../components/WorkspaceUi";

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
  const collect = async () => {
    if (!current) return;
    setCollecting(true);
    setError("");
    try {
      const result = await api.discover(current.id);
      if (day) setDay("");
      else await load();
      setNotice(
        demo
          ? "本地演示内容已更新"
          : "已采集 " +
              result.collected +
              " 条内容，生成 " +
              result.recommendations +
              " 条推荐",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setCollecting(false);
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
          if (
            filter === "ignored"
              ? item.status !== "ignored"
              : item.status === "ignored"
          )
            return false;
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
        <Button
          variant="primary"
          disabled={collecting}
          onClick={() => void collect()}
        >
          <ArrowsClockwiseIcon
            size={16}
            className={collecting ? "is-spinning" : ""}
          />
          {collecting ? "采集中" : "更新情报"}
        </Button>
      </div>
      <div className="workspace-subbar">
        <FilterTabs
          value={filter}
          onChange={setFilter}
          items={[
            {
              id: "all",
              label: "推荐内容",
              count: items.filter((item) => item.status !== "ignored").length,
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
            <ContentTile
              key={item.id}
              post={item.post!}
              score={item.score}
              reasons={item.reasons}
              ignored={item.status === "ignored"}
              busy={busy === key(item.post!)}
              onOpen={() => setDetail(item)}
              onIgnore={() => void ignore(item)}
              onArchive={() => void archive(item)}
            />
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
          onClose={() => setDetail(null)}
          onSaved={() => {
            void api.setRecommendationStatus(detail.id, "saved");
          }}
        />
      ) : null}
    </div>
  );
}
