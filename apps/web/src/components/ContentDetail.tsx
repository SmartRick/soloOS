import { useEffect, useState } from "react";
import type { Post, RecommendationReason, LibraryItem } from "@maitian/shared";
import {
  BookmarkSimpleIcon,
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  CopyIcon,
} from "@phosphor-icons/react";
import { api, type ContentDetailData } from "../api";
import { usePersona } from "../state/persona";
import { Button, formatNumber, formatDate, PLATFORM_LABELS } from "./ui";
import { Panel, Notice, MetricStrip, openExternal } from "./WorkspaceUi";
import { Cover } from "./Cover";
import { PlatformLogo } from "./PlatformLogo";

export function ContentDetail({
  post,
  reasons = [],
  onClose,
  onSaved,
}: {
  post: Post;
  reasons?: RecommendationReason[];
  onClose: () => void;
  onSaved?: (item: LibraryItem) => void;
}) {
  const { current } = usePersona();
  const [data, setData] = useState<ContentDetailData | null>(null);
  const [savedItem, setSavedItem] = useState<LibraryItem | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    void api
      .content(current.id, post.platform, post.postId, controller.signal)
      .then(setData)
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [current?.id, post.platform, post.postId]);
  const save = async () => {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const item = await api.saveLibrary({
        personaId: current.id,
        title: post.title,
        platform: post.platform,
        postId: post.postId,
        notes: reasons.map((r) => r.label).join("；"),
      });
      setSavedItem(item);
      setData((prev) => (prev ? { ...prev, libraryItem: item } : prev));
      setNotice("已加入当前画像的内容库");
      onSaved?.(item);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const archive = async () => {
    setBusy(true);
    setError("");
    try {
      const media = await api.archiveMedia(post.platform, post.postId);
      setData((prev) =>
        prev
          ? {
              ...prev,
              media: [
                media,
                ...prev.media.filter((item) => item.id !== media.id),
              ],
            }
          : prev,
      );
      setNotice("素材已存档，可在下方预览");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title="内容详情"
      drawer
      wide
      description={`${PLATFORM_LABELS[post.platform]} · ${post.authorName}`}
      onClose={onClose}
    >
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <div className="detail-hero">
        <Cover src={post.coverUrl} className="detail-cover" alt={post.title} />
        <div>
          <div className="detail-platform">
            <PlatformLogo platform={post.platform} />
            {PLATFORM_LABELS[post.platform]}
            <time>{formatDate(post.publishedAt)}</time>
          </div>
          <h2>{post.title}</h2>
          <p className="detail-author">
            {post.authorName}
            {data?.author?.followers
              ? ` · ${formatNumber(data.author.followers)} 粉丝`
              : ""}
          </p>
          <div className="ui-actions">
            <Button
              variant="primary"
              disabled={busy || !!data?.libraryItem || !!savedItem}
              onClick={() => void save()}
            >
              <BookmarkSimpleIcon size={16} />
              {data?.libraryItem || savedItem ? "已在内容库" : "加入内容库"}
            </Button>
            <Button onClick={() => openExternal(post.url)} disabled={!post.url}>
              <ArrowSquareOutIcon size={16} />
              原帖
            </Button>
            <Button onClick={() => void archive()} disabled={busy}>
              <DownloadSimpleIcon size={16} />
              存档
            </Button>
          </div>
        </div>
      </div>
      <MetricStrip
        items={[
          { label: "播放", value: formatNumber(post.metrics.views) },
          { label: "点赞", value: formatNumber(post.metrics.likes) },
          { label: "收藏", value: formatNumber(post.metrics.favorites) },
          { label: "评论", value: formatNumber(post.metrics.comments) },
        ]}
      />
      {reasons.length ? (
        <section className="detail-section">
          <h3>为什么值得关注</h3>
          {reasons.map((reason) => (
            <div className="detail-evidence" key={reason.code}>
              <span className="evidence-dot" />
              <div>
                <p>{reason.label}</p>
                <details>
                  <summary>查看数据依据</summary>
                  <pre>{JSON.stringify(reason.evidence, null, 2)}</pre>
                </details>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      <section className="detail-section">
        <div className="ui-section-title">
          <h3>原文内容</h3>
          <button
            className="ui-text-button"
            onClick={() =>
              void navigator.clipboard.writeText(post.text || post.title).then(
                () => setNotice("原文已复制"),
                () => setError("复制失败，请手动选取文字"),
              )
            }
          >
            <CopyIcon size={15} />
            复制
          </button>
        </div>
        <div className="detail-text">
          {post.text || "来源暂未提供完整正文，可打开原帖查看。"}
        </div>
        {post.hashtags.length ? (
          <div className="ui-tags">
            {post.hashtags.map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
          </div>
        ) : null}
      </section>
      {data?.media.length ? (
        <section className="detail-section">
          <h3>已存档素材</h3>
          <div className="detail-media">
            {data.media.map((asset) =>
              asset.kind === "video" ? (
                <video
                  key={asset.id}
                  src={`/api/archive/media/${asset.id}/file`}
                  controls
                  preload="metadata"
                />
              ) : (
                <a
                  key={asset.id}
                  href={`/api/archive/media/${asset.id}/file`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <img
                    src={`/api/archive/media/${asset.id}/file`}
                    alt={post.title}
                  />
                </a>
              ),
            )}
          </div>
        </section>
      ) : null}
      {data?.history.length ? (
        <section className="detail-section">
          <h3>
            指标记录 <small>{data.history.length} 次采样</small>
          </h3>
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>采样时间</th>
                  <th>播放</th>
                  <th>点赞</th>
                  <th>收藏</th>
                </tr>
              </thead>
              <tbody>
                {data.history
                  .slice()
                  .reverse()
                  .slice(0, 10)
                  .map((row) => (
                    <tr key={row.collectedAt}>
                      <td>{formatDate(row.collectedAt)}</td>
                      <td>{formatNumber(row.views)}</td>
                      <td>{formatNumber(row.likes)}</td>
                      <td>{formatNumber(row.favorites)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </Panel>
  );
}
