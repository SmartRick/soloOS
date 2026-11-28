import { useEffect, useState } from "react";
import {
  engagementOf,
  engagementRate,
  metricBasisLabel,
  ENGAGEMENT_FORMULA,
  type ContentAnalysis,
  type Post,
  type RecommendationReason,
  type LibraryItem,
} from "@maitian/shared";
import {
  BookmarkSimpleIcon,
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  CopyIcon,
  WaveformIcon,
  FileTextIcon,
} from "@phosphor-icons/react";
import { api, type ContentDetailData, type Job } from "../api";
import { usePersona } from "../state/persona";
import { Button, formatNumber, formatDate, PLATFORM_LABELS } from "./ui";
import { Panel, Notice, MetricStrip, openExternal } from "./WorkspaceUi";
import { Cover } from "./Cover";
import { MetricChart } from "./MetricChart";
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
  const [analysis, setAnalysis] = useState<ContentAnalysis | null>(null);
  const [analysisJob, setAnalysisJob] = useState<Job | null>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    void api
      .content(current.id, post.platform, post.postId, controller.signal)
      .then(setData)
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    void api
      .contentAnalysis(current.id, post.platform, post.postId)
      .then((result) => {
        if (controller.signal.aborted) return;
        setAnalysis(result.analysis);
        setAnalysisJob(result.job);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [current?.id, post.platform, post.postId]);
  useEffect(() => {
    if (!current || !analysisJob) return;
    if (analysisJob.status !== "pending" && analysisJob.status !== "running")
      return;
    const timer = window.setInterval(() => {
      void api
        .contentAnalysis(current.id, post.platform, post.postId)
        .then((result) => {
          setAnalysis(result.analysis);
          setAnalysisJob(result.job);
        })
        .catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [current?.id, post.platform, post.postId, analysisJob]);
  const startAnalysis = async () => {
    if (!current) return;
    setAnalysisBusy(true);
    setError("");
    try {
      const result = await api.analyzeContent(
        current.id,
        post.platform,
        post.postId,
      );
      setAnalysisJob(result.job);
      setNotice("转写任务已加入队列");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAnalysisBusy(false);
    }
  };
  const downloadSrt = () => {
    if (!analysis?.srt) return;
    const url = URL.createObjectURL(
      new Blob([analysis.srt], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${post.title.slice(0, 40) || "transcript"}.srt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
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
            {data?.author?.avatarUrl ? (
              <img
                className="detail-author-avatar"
                src={data.author.avatarUrl}
                alt={post.authorName}
              />
            ) : null}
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
            {post.type === "video" ? (
              <Button
                onClick={() => void startAnalysis()}
                disabled={
                  analysisBusy ||
                  analysisJob?.status === "pending" ||
                  analysisJob?.status === "running"
                }
              >
                <WaveformIcon size={16} />
                {analysisJob?.status === "pending" ||
                analysisJob?.status === "running"
                  ? "转写中…"
                  : analysis
                    ? "重新转写"
                    : "转写并拆解"}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {(() => {
        const rate = engagementRate(post.metrics, {
          views: post.metrics.views,
          followers: data?.author?.followers,
        });
        return (
          <>
            <MetricStrip
              items={[
                {
                  label: "播放",
                  value:
                    post.metrics.views == null
                      ? "平台未提供"
                      : formatNumber(post.metrics.views),
                  note:
                    post.metrics.views == null
                      ? "不能用播放作分母"
                      : "平台公开播放量",
                },
                {
                  label: "互动",
                  value: formatNumber(engagementOf(post.metrics)),
                  note: "赞 + 2评 + 2藏 + 3转",
                },
                {
                  label: "互动率",
                  value:
                    rate.value == null
                      ? "数据不足"
                      : (rate.value * 100).toFixed(2) + "%",
                  note: metricBasisLabel(rate.basis),
                },
                {
                  label: "收藏",
                  value: formatNumber(post.metrics.favorites),
                },
              ]}
            />
            <p className="metric-basis-note">
              指标口径：互动 = {ENGAGEMENT_FORMULA}；
              {rate.basis === "views"
                ? "互动率 = 互动 / 播放"
                : rate.basis === "followers"
                  ? "平台未提供播放，互动率 = 互动 / 作者粉丝"
                  : "缺少播放与粉丝，不计算互动率"}
              。跨平台不直接比较播放与点赞。
            </p>
          </>
        );
      })()}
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
      <section className="detail-section analysis-section">
        <div className="ui-section-title">
          <h3>转写与结构化拆解</h3>
          {analysis ? (
            <button className="ui-text-button" onClick={downloadSrt}>
              <DownloadSimpleIcon size={15} />
              下载 SRT
            </button>
          ) : null}
        </div>
        {analysis ? (
          <>
            <div className="analysis-features">
              <span>
                <b>{String(analysis.analysis.hook && (analysis.analysis.hook as { type?: string }).type || "未识别")}</b>
                <small>开头类型</small>
              </span>
              <span>
                <b>{String(analysis.features.wordCount ?? "—")}</b>
                <small>转写字数</small>
              </span>
              <span>
                <b>{String(analysis.features.segmentCount ?? "—")}</b>
                <small>句段</small>
              </span>
              <span>
                <b>
                  {analysis.features.duration != null
                    ? Math.round(Number(analysis.features.duration)) + "s"
                    : "—"}
                </b>
                <small>时长</small>
              </span>
            </div>
            {analysis.analysis.hook &&
            (analysis.analysis.hook as { firstLine?: string }).firstLine ? (
              <blockquote className="analysis-hook">
                {(analysis.analysis.hook as { firstLine?: string }).firstLine}
              </blockquote>
            ) : null}
            <details className="analysis-transcript">
              <summary>
                <FileTextIcon size={14} />
                查看全文转写
              </summary>
              <p>{analysis.transcript}</p>
            </details>
          </>
        ) : analysisJob?.status === "failed" ? (
          <div className="analysis-pending">
            <span className="analysis-error">
              {analysisJob.lastError || "转写失败"}
            </span>
            <Button size="sm" onClick={() => void startAnalysis()}>
              重试
            </Button>
          </div>
        ) : analysisJob?.status === "pending" ||
          analysisJob?.status === "running" ? (
          <p className="analysis-pending">
            正在转写，任务完成后这里会自动出现逐字稿与结构拆解。
          </p>
        ) : (
          <p className="analysis-pending">
            {post.type === "video"
              ? "目前只有原文。点击上方“转写并拆解”，会调用 DataX 提取逐字稿并生成开头、结构、CTA 等确定性特征。"
              : "这是图文内容，没有视频字幕；可直接参考原文和指标做手动拆解。"}
          </p>
        )}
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
          <div className="detail-trend-grid">
            <div className="detail-trend-card">
              <h4>
                互动趋势 <small>按采样时间</small>
              </h4>
              <MetricChart
                points={
                  data.snapshots.length >= 2
                    ? data.snapshots.map((row) => ({
                        label: row.day,
                        value: engagementOf(row),
                      }))
                    : data.history.map((row) => ({
                        label: formatDate(row.collectedAt).split(" ")[0] ?? "",
                        value: engagementOf(row),
                      }))
                }
                color="#7b5cff"
                height={112}
                ariaLabel="互动趋势"
              />
            </div>
            <div className="detail-trend-card">
              <h4>
                播放趋势 <small>缺失时显示为空</small>
              </h4>
              <MetricChart
                points={
                  data.snapshots.length >= 2
                    ? data.snapshots
                        .filter((row) => row.views != null)
                        .map((row) => ({
                          label: row.day,
                          value: row.views ?? 0,
                        }))
                    : data.history
                        .filter((row) => row.views != null)
                        .map((row) => ({
                          label:
                            formatDate(row.collectedAt).split(" ")[0] ?? "",
                          value: row.views ?? 0,
                        }))
                }
                color="#0071e3"
                height={112}
                ariaLabel="播放趋势"
                empty="该平台未提供历史播放量"
              />
            </div>
          </div>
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
