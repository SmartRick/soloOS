import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  engagementOf,
  engagementRate,
  metricBasisLabel,
  ENGAGEMENT_FORMULA,
  toPublishPlatform,
  type ContentAnalysis,
  type LibraryItem,
  type Post,
  type PublishPlatform,
  type RecommendationReason,
} from "@maitian/shared";
import {
  ArrowRightIcon,
  ArrowSquareOutIcon,
  BookmarkSimpleIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  CopyIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FileTextIcon,
  ImageIcon,
  LightbulbIcon,
  MagicWandIcon,
  PaperPlaneTiltIcon,
  SparkleIcon,
  WaveformIcon,
} from "@phosphor-icons/react";
import {
  api,
  type ContentDetailData,
  type ContentRewriteDraft,
  type Job,
} from "../api";
import { usePersona } from "../state/persona";
import { Button, formatDate, formatNumber, PLATFORM_LABELS } from "./ui";
import { Notice, openExternal, Panel } from "./WorkspaceUi";
import { Cover } from "./Cover";
import { MetricChart } from "./MetricChart";
import { PlatformLogo } from "./PlatformLogo";

type DetailTab = "analysis" | "rewrite";
type RewriteStyle = "oral" | "xhs" | "tutorial" | "story" | "contrarian";

const REWRITE_STYLES: Array<{ id: RewriteStyle; label: string }> = [
  { id: "oral", label: "口播脚本" },
  { id: "xhs", label: "小红书图文" },
  { id: "tutorial", label: "干货清单" },
  { id: "story", label: "故事共鸣" },
  { id: "contrarian", label: "反差观点" },
];

const QUICK_REFINES = [
  "开头更抓人，前 3 秒直给反差",
  "语气更口语化，像朋友聊天",
  "精简 30%，去掉废话和套话",
  "去掉 AI 味和营销感",
  "结尾加一个低门槛评论互动问题",
];

const TARGET_PLATFORMS: Array<{ id: string; label: string }> = [
  { id: "xiaohongshu", label: "小红书" },
  { id: "douyin", label: "抖音" },
  { id: "bilibili", label: "B站" },
  { id: "channels", label: "视频号" },
  { id: "kuaishou", label: "快手" },
  { id: "zhihu", label: "知乎" },
  { id: "wechat", label: "公众号" },
  { id: "youtube", label: "YouTube" },
];

function asStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

interface StructureStep {
  part: string;
  range: string;
  summary: string;
}

function asStructure(value: unknown): StructureStep[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === "object"))
    .map((v) => ({
      part: String(v.part ?? "body"),
      range: String(v.range ?? ""),
      summary: String(v.summary ?? ""),
    }))
    .filter((s) => s.summary);
}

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
  const navigate = useNavigate();
  const { current } = usePersona();
  const [data, setData] = useState<ContentDetailData | null>(null);
  const [savedItem, setSavedItem] = useState<LibraryItem | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [tab, setTab] = useState<DetailTab>("analysis");
  const [slideIdx, setSlideIdx] = useState(0);
  const [zoomSrc, setZoomSrc] = useState<string | null>(null);

  // Analysis state
  const [analysis, setAnalysis] = useState<ContentAnalysis | null>(null);
  const [analysisJob, setAnalysisJob] = useState<Job | null>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);

  // Rewrite & interactive refine state
  const [rewrites, setRewrites] = useState<ContentRewriteDraft[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string>("");
  const [style, setStyle] = useState<RewriteStyle>(
    post.type === "video" ? "oral" : "xhs",
  );
  const [targetPlatform, setTargetPlatform] = useState<string>(post.platform);
  const [genInstruction, setGenInstruction] = useState("");
  const [refineInput, setRefineInput] = useState("");
  const [refineHistory, setRefineHistory] = useState<
    Array<{ role: "user" | "assistant"; content: string }>
  >([]);
  const [rewriteBusy, setRewriteBusy] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);

  // Editable view of currently selected rewrite draft
  const [editTitle, setEditTitle] = useState("");
  const [editHook, setEditHook] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editTags, setEditTags] = useState("");

  const selectDraft = (draft: ContentRewriteDraft) => {
    setActiveDraftId(draft.id);
    setEditTitle(draft.title);
    setEditHook(draft.hook || "");
    setEditBody(draft.body);
    setEditTags((draft.tags ?? []).join(", "));
  };

  useEffect(() => {
    setSlideIdx(0);
    if (!current) return;
    const controller = new AbortController();
    void api
      .content(current.id, post.platform, post.postId, controller.signal)
      .then((res) => {
        setData(res);
        if (res.analysis) setAnalysis(res.analysis);
        if (res.rewrites?.length) {
          setRewrites(res.rewrites);
          selectDraft(res.rewrites[res.rewrites.length - 1]!);
        }
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    void api
      .contentAnalysis(current.id, post.platform, post.postId)
      .then((result) => {
        if (controller.signal.aborted) return;
        setAnalysis(result.analysis);
        setAnalysisJob(result.job);
        if (result.rewrites?.length) {
          setRewrites(result.rewrites);
          setActiveDraftId((prev) => {
            if (prev) return prev;
            const latest = result.rewrites![result.rewrites!.length - 1]!;
            setEditTitle(latest.title);
            setEditHook(latest.hook || "");
            setEditBody(latest.body);
            setEditTags((latest.tags ?? []).join(", "));
            return latest.id;
          });
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [current?.id, post.platform, post.postId]);

  useEffect(() => {
    if (!current || !analysisJob) return;
    if (analysisJob.status !== "pending" && analysisJob.status !== "running") return;
    const timer = window.setInterval(() => {
      void api
        .contentAnalysis(current.id, post.platform, post.postId)
        .then((result) => {
          setAnalysis(result.analysis);
          setAnalysisJob(result.job);
          if (result.rewrites?.length && rewrites.length === 0) {
            setRewrites(result.rewrites);
          }
        })
        .catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [current?.id, post.platform, post.postId, analysisJob, rewrites.length]);

  const gallery = useMemo(() => {
    const list = data?.galleryUrls?.length
      ? data.galleryUrls
      : post.coverUrl
        ? [post.coverUrl]
        : [];
    return [...new Set(list.filter(Boolean))];
  }, [data?.galleryUrls, post.coverUrl]);

  const archivedVideo = useMemo(
    () => data?.media.find((m) => m.kind === "video") ?? null,
    [data?.media],
  );

  const isAnalyzing =
    analysisBusy ||
    analysisJob?.status === "pending" ||
    analysisJob?.status === "running";

  const activeDraft = useMemo(
    () => rewrites.find((r) => r.id === activeDraftId) ?? null,
    [rewrites, activeDraftId],
  );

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
      if (result.analysis) {
        setAnalysis(result.analysis);
        setAnalysisJob(null);
        setNotice(
          post.type === "video"
            ? "已完成视频内容解析与拆解"
            : "已完成图文多模态视觉解析",
        );
      } else if (result.job) {
        setAnalysisJob(result.job);
        setNotice(
          post.type === "video"
            ? "视频解析任务已加入后台队列"
            : "图文多模态解析任务已加入后台队列",
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAnalysisBusy(false);
    }
  };

  const runGenerateRewrite = async (overrideInstruction?: string) => {
    if (!current) return;
    setRewriteBusy(true);
    setError("");
    try {
      const inst = (overrideInstruction ?? genInstruction).trim();
      const res = await api.rewriteContent(
        current.id,
        post.platform,
        post.postId,
        {
          mode: "generate",
          style,
          targetPlatform,
          instruction: inst || undefined,
        },
      );
      setRewrites(res.rewrites);
      selectDraft(res.draft);
      setRefineHistory([
        {
          role: "user",
          content: inst || `按「${REWRITE_STYLES.find((s) => s.id === style)?.label}」风格洗稿`,
        },
        {
          role: "assistant",
          content: `已生成 v${res.draft.version}：${res.draft.title}`,
        },
      ]);
      setNotice(`已生成洗稿 v${res.draft.version}，可直接在下方提修改意见`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setRewriteBusy(false);
    }
  };

  const runRefineRewrite = async (instructionText?: string) => {
    if (!current) return;
    const cmd = (instructionText ?? refineInput).trim();
    if (!cmd) return;
    setRewriteBusy(true);
    setError("");
    try {
      const tags = editTags
        .split(/[,，、#\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await api.rewriteContent(
        current.id,
        post.platform,
        post.postId,
        {
          mode: "refine",
          style,
          targetPlatform,
          instruction: cmd,
          currentDraft: {
            title: editTitle.trim() || post.title,
            hook: editHook.trim() || undefined,
            body: editBody,
            tags,
          },
          history: refineHistory,
        },
      );
      setRewrites(res.rewrites);
      selectDraft(res.draft);
      setRefineInput("");
      setRefineHistory((prev) => [
        ...prev,
        { role: "user", content: cmd },
        {
          role: "assistant",
          content:
            res.draft.changeNotes[0] || `已按要求更新为 v${res.draft.version}`,
        },
      ]);
      setNotice(`已按你的意见更新为 v${res.draft.version}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setRewriteBusy(false);
    }
  };

  const saveOriginalToLibrary = async () => {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const item = await api.saveLibrary({
        personaId: current.id,
        title: post.title,
        platform: post.platform,
        postId: post.postId,
        coverUrl: post.coverUrl || undefined,
        notes: [
          reasons.map((r) => r.label).join("；"),
          analysis?.transcript ? `\n\n【解析原文】\n${analysis.transcript}` : "",
        ]
          .filter(Boolean)
          .join(""),
      });
      setSavedItem(item);
      setData((prev) => (prev ? { ...prev, libraryItem: item } : prev));
      setNotice("原作品已加入内容库");
      onSaved?.(item);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveRewriteToLibrary = async (goPublish = false) => {
    if (!current) return;
    if (!editTitle.trim() && !editBody.trim()) {
      setError("请先生成或填写洗稿内容");
      return;
    }
    setDraftSaving(true);
    setError("");
    try {
      const tags = editTags
        .split(/[,，、#\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const composedBody = editHook.trim()
        ? `> 开头钩子：${editHook.trim()}\n\n${editBody.trim()}`
        : editBody.trim();
      const pubPlat = toPublishPlatform(targetPlatform) as PublishPlatform | null;
      const item = await api.saveLibrary({
        personaId: current.id,
        kind: "draft",
        status: "scripting",
        title: editTitle.trim() || `${post.title}（改写）`,
        angle: editHook.trim().slice(0, 400),
        body: composedBody,
        notes: `灵感来源：${PLATFORM_LABELS[post.platform] ?? post.platform} · ${post.authorName}\n原标题：${post.title}\n原链接：${post.url || "无"}`,
        tags,
        platform: targetPlatform,
        targetPlatforms: pubPlat ? [pubPlat] : undefined,
        coverUrl: post.coverUrl || undefined,
      });
      if (goPublish) {
        const pkg = await api.libraryPublishPackage(current.id, item.id, {
          mode: "create",
          platforms: pubPlat ? [pubPlat] : ["bilibili", "douyin", "xhs", "channels"],
          writeFiles: true,
        });
        onSaved?.(item);
        onClose();
        if (pkg.episode?.id) {
          navigate(`/publishing?view=${encodeURIComponent(`#/ep/${pkg.episode.id}`)}`);
        } else {
          navigate("/publishing");
        }
        return;
      }
      setNotice("洗稿草稿已存入内容库，可随时继续编辑");
      onSaved?.(item);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setDraftSaving(false);
    }
  };

  const archiveMedia = async () => {
    setBusy(true);
    setError("");
    try {
      const media = await api.archiveMedia(post.platform, post.postId);
      setData((prev) =>
        prev
          ? {
              ...prev,
              media: [media, ...prev.media.filter((item) => item.id !== media.id)],
            }
          : prev,
      );
      setNotice("素材已存档到本地");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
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

  const copyFullRewrite = () => {
    const tags = editTags
      .split(/[,，、#\s]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => `#${t}`)
      .join(" ");
    const full = [editTitle.trim(), editHook.trim(), editBody.trim(), tags]
      .filter(Boolean)
      .join("\n\n");
    void navigator.clipboard
      .writeText(full)
      .then(() => setNotice("已复制完整洗稿文案"));
  };

  const rate = engagementRate(post.metrics, {
    views: post.metrics.views,
    followers: data?.author?.followers,
  });

  const analysisObj = analysis?.analysis ?? {};
  const hookObj =
    analysisObj.hook && typeof analysisObj.hook === "object"
      ? (analysisObj.hook as { type?: string; firstLine?: string; why?: string })
      : null;
  const summaryText =
    typeof analysisObj.summary === "string" ? analysisObj.summary : "";
  const ocrText =
    typeof analysisObj.ocrText === "string" ? analysisObj.ocrText : "";
  const visualNotes = asStrings(analysisObj.visualNotes);
  const whyItWorks = asStrings(analysisObj.whyItWorks);
  const takeaways = asStrings(analysisObj.takeaways);
  const reusableAngles = asStrings(analysisObj.reusableAngles);
  const structure = asStructure(analysisObj.structure);
  const imagesAnalyzed = Number(
    analysisObj.imagesAnalyzed ?? analysis?.features?.imagesAnalyzed ?? 0,
  );
  const hasRealAnalysis = Boolean(
    analysis &&
      (analysis.transcript.trim() ||
        summaryText ||
        visualNotes.length ||
        whyItWorks.length ||
        structure.length),
  );

  const safeSlideIdx = gallery.length
    ? Math.min(slideIdx, gallery.length - 1)
    : 0;
  const activeImage = gallery[safeSlideIdx] ?? "";

  return (
    <Panel
      title={post.title || "内容详情"}
      wide
      className="cd-modal-panel"
      onClose={onClose}
    >
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />

      <div className="cd-split">
        {/* ── 左栏：原作品预览 + 指标 + 原文 ──────────────────────────────── */}
        <aside className="cd-left">
          <div className="cd-media-stage">
            {archivedVideo ? (
              <video
                src={`/api/archive/media/${archivedVideo.id}/file`}
                controls
                preload="metadata"
              />
            ) : activeImage ? (
              <>
                <button
                  type="button"
                  className="cd-media-btn"
                  title="点击放大查看"
                  onClick={() => setZoomSrc(activeImage)}
                >
                  <Cover src={activeImage} className="cd-media-img" alt={post.title} />
                </button>
                {gallery.length > 1 ? (
                  <>
                    <button
                      type="button"
                      className="cd-slide-nav is-prev"
                      aria-label="上一张"
                      onClick={() =>
                        setSlideIdx((i) => (i - 1 + gallery.length) % gallery.length)
                      }
                    >
                      <CaretLeftIcon size={16} weight="bold" />
                    </button>
                    <button
                      type="button"
                      className="cd-slide-nav is-next"
                      aria-label="下一张"
                      onClick={() => setSlideIdx((i) => (i + 1) % gallery.length)}
                    >
                      <CaretRightIcon size={16} weight="bold" />
                    </button>
                    <span className="cd-slide-count">
                      {safeSlideIdx + 1} / {gallery.length}
                    </span>
                  </>
                ) : null}
              </>
            ) : (
              <div className="cd-media-empty">
                <ImageIcon size={26} weight="duotone" />
                <span>暂无封面图</span>
              </div>
            )}
            <span className="cd-kind-pill">
              {post.type === "video"
                ? `视频${post.duration ? ` · ${Math.round(post.duration)}s` : ""}`
                : gallery.length > 1
                  ? `图文 · ${gallery.length} 张`
                  : "图文"}
            </span>
          </div>

          {!archivedVideo && gallery.length > 1 ? (
            <div className="cd-thumb-strip">
              {gallery.map((src, idx) => (
                <button
                  key={`${src}-${idx}`}
                  type="button"
                  className={`cd-thumb${idx === safeSlideIdx ? " is-on" : ""}`}
                  onClick={() => setSlideIdx(idx)}
                >
                  <Cover
                    src={src}
                    className="cd-thumb-img"
                    alt={`第 ${idx + 1} 张`}
                    fallback={<span className="cd-thumb-fallback">{idx + 1}</span>}
                  />
                </button>
              ))}
            </div>
          ) : null}

          <div className="cd-meta-bar">
            <div className="cd-author-row">
              {data?.author?.avatarUrl ? (
                <img
                  className="cd-avatar"
                  src={data.author.avatarUrl}
                  alt={post.authorName}
                />
              ) : (
                <PlatformLogo platform={post.platform} />
              )}
              <div className="cd-author-info">
                <strong>{post.authorName || "未知作者"}</strong>
                <small>
                  {PLATFORM_LABELS[post.platform]}
                  {data?.author?.followers
                    ? ` · ${formatNumber(data.author.followers)} 粉`
                    : ""}
                  {post.publishedAt ? ` · ${formatDate(post.publishedAt)}` : ""}
                </small>
              </div>
            </div>
            <div className="cd-meta-actions">
              <Button
                size="sm"
                variant={data?.libraryItem || savedItem ? "default" : "primary"}
                disabled={busy || !!data?.libraryItem || !!savedItem}
                onClick={() => void saveOriginalToLibrary()}
              >
                <BookmarkSimpleIcon size={14} />
                {data?.libraryItem || savedItem ? "已入库" : "收藏原帖"}
              </Button>
              <Button
                size="sm"
                onClick={() => openExternal(post.url)}
                disabled={!post.url}
              >
                <ArrowSquareOutIcon size={14} />
                原帖
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void archiveMedia()}>
                <DownloadSimpleIcon size={14} />
                存档
              </Button>
            </div>
          </div>

          <div
            className="cd-metrics"
            title={`互动 = ${ENGAGEMENT_FORMULA}；${metricBasisLabel(rate.basis)}`}
          >
            <div>
              <small>播放</small>
              <b>{post.metrics.views == null ? "–" : formatNumber(post.metrics.views)}</b>
            </div>
            <div>
              <small>点赞</small>
              <b>{formatNumber(post.metrics.likes)}</b>
            </div>
            <div>
              <small>收藏</small>
              <b>{formatNumber(post.metrics.favorites)}</b>
            </div>
            <div>
              <small>互动率</small>
              <b>{rate.value == null ? "–" : `${(rate.value * 100).toFixed(1)}%`}</b>
            </div>
          </div>

          {reasons.length ? (
            <div className="cd-block">
              <h4>推荐理由</h4>
              <div className="cd-reason-list">
                {reasons.map((r) => (
                  <div className="cd-reason-item" key={r.code}>
                    <SparkleIcon size={13} weight="fill" />
                    <span>{r.label}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="cd-block">
            <div className="cd-block-head">
              <h4>原帖文案</h4>
              <button
                type="button"
                className="ui-text-button"
                style={{ fontSize: 11.5 }}
                onClick={() =>
                  void navigator.clipboard
                    .writeText(post.text || post.title)
                    .then(() => setNotice("原文已复制"))
                }
              >
                <CopyIcon size={13} /> 复制
              </button>
            </div>
            <div className="cd-source-text">
              {post.text || "来源暂未提供完整正文，可打开原帖或点击右侧 AI 解析查看。"}
            </div>
            {post.hashtags.length ? (
              <div className="ui-tags" style={{ marginTop: 8 }}>
                {post.hashtags.map((tag) => (
                  <span key={tag}>#{tag}</span>
                ))}
              </div>
            ) : null}
          </div>

          {data && data.history.length >= 2 ? (
            <details className="cd-fold">
              <summary>历史采样走势（{data.history.length} 次）</summary>
              <div style={{ paddingTop: 10 }}>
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
                  color="#0071e3"
                  height={96}
                  ariaLabel="互动趋势"
                />
              </div>
            </details>
          ) : null}
        </aside>

        {/* ── 右栏：双 Tab 工作台（智能拆解 / AI 洗稿与精修） ────────────── */}
        <section className="cd-right">
          <div className="cd-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "analysis"}
              className={`cd-tab${tab === "analysis" ? " is-active" : ""}`}
              onClick={() => setTab("analysis")}
            >
              {post.type === "video" ? (
                <WaveformIcon size={15} weight="duotone" />
              ) : (
                <EyeIcon size={15} weight="duotone" />
              )}
              <span>智能拆解</span>
              {hasRealAnalysis ? (
                <CheckCircleIcon size={13} weight="fill" color="#1f9d44" />
              ) : isAnalyzing ? (
                <CircleNotchIcon size={13} className="is-spinning" />
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rewrite"}
              className={`cd-tab${tab === "rewrite" ? " is-active" : ""}`}
              onClick={() => setTab("rewrite")}
            >
              <MagicWandIcon size={15} weight="duotone" />
              <span>AI 洗稿与精修</span>
              {rewrites.length ? <small>{rewrites.length}</small> : null}
            </button>

            <div className="cd-tabs-right">
              {tab === "analysis" ? (
                <Button
                  size="sm"
                  variant={hasRealAnalysis ? "default" : "primary"}
                  disabled={isAnalyzing}
                  onClick={() => void startAnalysis()}
                >
                  {isAnalyzing ? (
                    <CircleNotchIcon size={13} className="is-spinning" />
                  ) : (
                    <SparkleIcon size={13} weight="duotone" />
                  )}
                  {isAnalyzing
                    ? "解析中…"
                    : hasRealAnalysis
                      ? "重新解析"
                      : post.type === "video"
                        ? "转写并 AI 拆解"
                        : "AI 识图解析"}
                </Button>
              ) : null}
            </div>
          </div>

          {/* ── Tab 1: 智能拆解（视频转写 + 图文多模态视觉） ──────────────── */}
          {tab === "analysis" ? (
            <div className="cd-pane">
              {isAnalyzing ? (
                <div className="cd-empty-state">
                  <CircleNotchIcon size={28} className="is-spinning" color="var(--accent)" />
                  <strong>
                    {post.type === "video"
                      ? "正在提取逐字稿并进行 AI 结构拆解…"
                      : "正在用多模态模型识别图片文字与视觉排版…"}
                  </strong>
                  <p>后台自动运行中，可关闭弹窗先看其他内容，稍后回来查看结果。</p>
                </div>
              ) : analysisJob?.status === "failed" && !hasRealAnalysis ? (
                <div className="cd-empty-state">
                  <strong style={{ color: "var(--crit)" }}>
                    {analysisJob.lastError || "解析失败"}
                  </strong>
                  <Button variant="primary" size="sm" onClick={() => void startAnalysis()}>
                    重新解析
                  </Button>
                </div>
              ) : hasRealAnalysis && analysis ? (
                <div className="cd-analysis-body">
                  {summaryText ? (
                    <div className="cd-summary-card">
                      <div className="cd-summary-badges">
                        <span className="sys-cap-tag is-accent">
                          {post.type === "video" ? "视频拆解" : "图文多模态解析"}
                        </span>
                        {imagesAnalyzed > 0 ? (
                          <span className="sys-cap-tag">已识别 {imagesAnalyzed} 张图</span>
                        ) : null}
                        {analysis.features.wordCount ? (
                          <span className="sys-cap-tag">
                            {String(analysis.features.wordCount)} 字
                          </span>
                        ) : null}
                        {analysis.model ? (
                          <span className="cd-model-label">{analysis.model}</span>
                        ) : null}
                      </div>
                      <p>{summaryText}</p>
                    </div>
                  ) : null}

                  {hookObj?.firstLine ? (
                    <div className="cd-hook-card">
                      <div className="cd-hook-head">
                        <small>开头钩子</small>
                        {hookObj.type ? <b>{hookObj.type}</b> : null}
                      </div>
                      <blockquote>{hookObj.firstLine}</blockquote>
                      {hookObj.why ? <p>{hookObj.why}</p> : null}
                    </div>
                  ) : null}

                  {visualNotes.length ? (
                    <div className="cd-section">
                      <h4>
                        <EyeIcon size={14} weight="duotone" /> 画面与排版视觉解析
                      </h4>
                      <ul className="cd-bullet-list">
                        {visualNotes.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {whyItWorks.length ? (
                    <div className="cd-section">
                      <h4>为什么能火 / 爆款逻辑</h4>
                      <ul className="cd-bullet-list is-good">
                        {whyItWorks.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {structure.length ? (
                    <div className="cd-section">
                      <h4>内容结构节奏</h4>
                      <div className="cd-struct-list">
                        {structure.map((step, i) => (
                          <div className="cd-struct-row" key={i}>
                            <span className={`cd-struct-tag is-${step.part}`}>
                              {step.range || `第 ${i + 1} 段`}
                            </span>
                            <p>{step.summary}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {takeaways.length ? (
                    <div className="cd-section">
                      <h4>可复用要点</h4>
                      <ul className="cd-bullet-list">
                        {takeaways.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {reusableAngles.length ? (
                    <div className="cd-section">
                      <h4>
                        <LightbulbIcon size={14} weight="duotone" /> 一键选角度去洗稿
                      </h4>
                      <div className="cd-angle-chips">
                        {reusableAngles.map((angle, i) => (
                          <button
                            key={i}
                            type="button"
                            className="cd-angle-chip"
                            onClick={() => {
                              setGenInstruction(angle);
                              setTab("rewrite");
                              void runGenerateRewrite(angle);
                            }}
                          >
                            <span>{angle}</span>
                            <ArrowRightIcon size={12} />
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {ocrText ? (
                    <details className="cd-fold">
                      <summary>
                        <ImageIcon size={14} /> 图片 OCR 识别文字
                      </summary>
                      <pre className="cd-transcript-pre">{ocrText}</pre>
                    </details>
                  ) : null}

                  {analysis.transcript ? (
                    <details className="cd-fold" open={!summaryText}>
                      <summary>
                        <FileTextIcon size={14} />
                        {post.type === "video" ? "原始口播逐字稿" : "完整图文整理稿"}
                        <span className="cd-fold-tools" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="ui-text-button"
                            style={{ fontSize: 11.5 }}
                            onClick={() =>
                              void navigator.clipboard
                                .writeText(analysis.transcript)
                                .then(() => setNotice("已复制原文稿"))
                            }
                          >
                            <CopyIcon size={12} /> 复制
                          </button>
                          {analysis.srt ? (
                            <button
                              type="button"
                              className="ui-text-button"
                              style={{ fontSize: 11.5 }}
                              onClick={downloadSrt}
                            >
                              SRT
                            </button>
                          ) : null}
                        </span>
                      </summary>
                      <pre className="cd-transcript-pre">{analysis.transcript}</pre>
                    </details>
                  ) : null}

                  <div className="cd-cta-banner">
                    <div>
                      <strong>解析已就绪，直接改写成你的原创稿？</strong>
                      <small>保留爆款骨架，自动换成「{current?.name}」的口吻与受众视角</small>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setTab("rewrite");
                        if (!rewrites.length) void runGenerateRewrite();
                      }}
                    >
                      <MagicWandIcon size={14} /> 去 AI 洗稿
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="cd-empty-state">
                  <span className="cd-empty-icon">
                    {post.type === "video" ? (
                      <WaveformIcon size={26} weight="duotone" />
                    ) : (
                      <EyeIcon size={26} weight="duotone" />
                    )}
                  </span>
                  <strong>
                    {post.type === "video"
                      ? "尚未解析这条视频"
                      : "尚未解析这篇图文作品"}
                  </strong>
                  <p>
                    {post.type === "video"
                      ? "自动提取口播逐字稿，并用 AI 拆解开头钩子、内容结构与爆款逻辑。"
                      : "直接把作品图片交给已配置的多模态 AI 模型，识别画面文字、构图排版与选题思路。"}
                  </p>
                  <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}>
                    <Button variant="primary" onClick={() => void startAnalysis()}>
                      <SparkleIcon size={15} weight="duotone" />
                      {post.type === "video" ? "立即转写并拆解" : "立即多模态识图解析"}
                    </Button>
                    <Button onClick={() => setTab("rewrite")}>
                      先直接洗稿 <ArrowRightIcon size={13} />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* ── Tab 2: AI 洗稿与对话式精修 ────────────────────────────────── */
            <div className="cd-pane cd-rewrite-pane">
              <div className="cd-rw-toolbar">
                <div className="cd-rw-styles">
                  {REWRITE_STYLES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={rewriteBusy}
                      className={`cd-style-pill${style === item.id ? " is-on" : ""}`}
                      onClick={() => setStyle(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <select
                  className="ops-form-select cd-rw-plat"
                  aria-label="目标发布平台"
                  value={targetPlatform}
                  disabled={rewriteBusy}
                  onChange={(e) => setTargetPlatform(e.target.value)}
                >
                  {TARGET_PLATFORMS.map((p) => (
                    <option key={p.id} value={p.id}>
                      发往：{p.label}
                    </option>
                  ))}
                </select>
              </div>

              {!rewrites.length ? (
                <div className="cd-rw-init">
                  <textarea
                    rows={3}
                    className="ops-form-textarea"
                    placeholder="可选：写下你的洗稿方向（例如：结合我做独立开发的经历，目标受众是新手程序员，语气真诚不鸡血）"
                    value={genInstruction}
                    disabled={rewriteBusy}
                    onChange={(e) => setGenInstruction(e.target.value)}
                  />
                  <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                    <span className="ops-field-hint">
                      {hasRealAnalysis
                        ? "已自动关联完整解析稿与当前画像上下文"
                        : "当前基于原帖正文洗稿（先做「智能拆解」效果更准）"}
                    </span>
                    <Button
                      variant="primary"
                      disabled={rewriteBusy}
                      onClick={() => void runGenerateRewrite()}
                    >
                      {rewriteBusy ? (
                        <CircleNotchIcon size={14} className="is-spinning" />
                      ) : (
                        <MagicWandIcon size={14} weight="duotone" />
                      )}
                      {rewriteBusy ? "AI 改写中…" : "一键 AI 洗稿"}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {/* 版本切换条 */}
                  <div className="cd-rw-versions">
                    <div className="cd-rw-ver-pills">
                      {rewrites.map((ver) => (
                        <button
                          key={ver.id}
                          type="button"
                          className={`cd-ver-pill${ver.id === activeDraftId ? " is-on" : ""}`}
                          title={ver.instruction || (ver.mode === "generate" ? "首次洗稿" : "AI 精修")}
                          onClick={() => selectDraft(ver)}
                        >
                          v{ver.version}
                          <span>{ver.mode === "generate" ? "初稿" : "精修"}</span>
                        </button>
                      ))}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={rewriteBusy}
                      onClick={() => void runGenerateRewrite()}
                    >
                      <SparkleIcon size={13} /> 换角度重写
                    </Button>
                  </div>

                  {/* 可编辑的洗稿成品区 */}
                  <div className="cd-rw-editor">
                    {activeDraft?.changeNotes?.length ? (
                      <div className="cd-rw-notes">
                        <strong>v{activeDraft.version} 改写说明</strong>
                        <ul>
                          {activeDraft.changeNotes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <label className="ops-field">
                      <div className="pub-label-row">
                        <span className="ops-field-label">标题</span>
                        <span className="pub-char-count">
                          {Array.from(editTitle.trim()).length} 字
                        </span>
                      </div>
                      <input
                        className="ops-form-input"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                      />
                    </label>

                    <label className="ops-field">
                      <span className="ops-field-label">开头钩子（前 3 秒 / 首图金句）</span>
                      <input
                        className="ops-form-input"
                        value={editHook}
                        placeholder="留空则直接从正文开始"
                        onChange={(e) => setEditHook(e.target.value)}
                      />
                    </label>

                    <label className="ops-field">
                      <div className="pub-label-row">
                        <span className="ops-field-label">正文 / 口播脚本（支持直接手改）</span>
                        <button
                          type="button"
                          className="ui-text-button"
                          style={{ fontSize: 11.5 }}
                          onClick={copyFullRewrite}
                        >
                          <CopyIcon size={12} /> 复制全文
                        </button>
                      </div>
                      <textarea
                        rows={9}
                        className="ops-form-textarea cd-rw-textarea"
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                      />
                    </label>

                    <label className="ops-field">
                      <span className="ops-field-label">推荐话题标签</span>
                      <input
                        className="ops-form-input"
                        value={editTags}
                        onChange={(e) => setEditTags(e.target.value)}
                      />
                    </label>
                  </div>

                  {/* 底部 AI 定点精修栏 */}
                  <div className="cd-rw-refine-box">
                    <div className="cd-rw-quick">
                      {QUICK_REFINES.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          disabled={rewriteBusy}
                          onClick={() => void runRefineRewrite(chip)}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <form
                      className="cd-rw-input-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runRefineRewrite();
                      }}
                    >
                      <input
                        className="ops-form-input"
                        disabled={rewriteBusy}
                        placeholder="哪里不满意？直接告诉 AI 怎么改（如：第二段加个真实对比案例）"
                        value={refineInput}
                        onChange={(e) => setRefineInput(e.target.value)}
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="primary"
                        disabled={rewriteBusy || !refineInput.trim()}
                      >
                        {rewriteBusy ? (
                          <CircleNotchIcon size={13} className="is-spinning" />
                        ) : (
                          <PaperPlaneTiltIcon size={13} weight="fill" />
                        )}
                        {rewriteBusy ? "修改中" : "AI 修改"}
                      </Button>
                    </form>
                    <div className="cd-rw-footer">
                      <Button
                        size="sm"
                        disabled={draftSaving || rewriteBusy}
                        onClick={() => void saveRewriteToLibrary(false)}
                      >
                        <BookmarkSimpleIcon size={14} /> 存入内容库
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={draftSaving || rewriteBusy}
                        onClick={() => void saveRewriteToLibrary(true)}
                      >
                        <PaperPlaneTiltIcon size={14} /> 直接去发布
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </div>

      {zoomSrc ? (
        <Panel wide title="查看大图" onClose={() => setZoomSrc(null)}>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <img
              src={zoomSrc}
              alt=""
              style={{
                maxWidth: "100%",
                maxHeight: "76vh",
                borderRadius: 12,
                objectFit: "contain",
              }}
            />
          </div>
        </Panel>
      ) : null}
    </Panel>
  );
}
