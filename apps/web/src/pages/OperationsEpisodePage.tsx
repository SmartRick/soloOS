import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { PUBLISH_PLATFORMS, type PublishPlatform } from "@maitian/shared";
import {
  ArrowCounterClockwiseIcon,
  ArrowLeftIcon,
  ArrowsClockwiseIcon,
  ChartLineUpIcon,
  CheckCircleIcon,
  CopyIcon,
  FileTextIcon,
  FilmStripIcon,
  FloppyDiskIcon,
  FolderOpenIcon,
  ImageIcon,
  LinkSimpleIcon,
  MagnifyingGlassPlusIcon,
  NotebookIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlayIcon,
  PuzzlePieceIcon,
  ShieldCheckIcon,
  SparkleIcon,
  TerminalWindowIcon,
  TrashIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import {
  api,
  ApiError,
  type LegacyPublishEpisodeDetail,
  type LegacyPublishReview,
  type LegacyPublishTask,
  type PublishAiCopyResult,
  type PublishEpisodeMediaItem,
  type PublishEpisodeReadiness,
  type PublishReadinessItem,
  type PublishValidateResult,
} from "../api";
import { usePersona } from "../state/persona";
import { ArchiveNotesPanel } from "../components/ArchiveNotesPanel";
import { LegacyLogo } from "../components/LegacyLogo";
import {
  LegacyLineChart,
  type LegacyLinePoint,
} from "../components/LegacyLineChart";
import { AppleSwitch, PlatformChip, StatusChip } from "../components/PublishUi";
import { Button, RequiredMark } from "../components/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ActionMenu,
  FilterTabs,
  Notice,
  Panel,
} from "../components/WorkspaceUi";
import { fmt, when } from "../components/publish-format";
import { legacyPlatformName } from "../components/legacy-names";

const OVERSEAS_SUBMIT_PLATFORMS = new Set([
  "instagram",
  "threads",
  "youtube",
  "x",
]);

const TASK_STATE_CHOICES = [
  { value: "planned", label: "待发布" },
  { value: "scheduled", label: "已定时" },
  { value: "awaiting_user", label: "待你点发布" },
  { value: "filled", label: "已填写" },
  { value: "published", label: "已发布" },
  { value: "failed", label: "异常" },
  { value: "not_logged_in", label: "未登录" },
  { value: "skipped", label: "已跳过" },
] as const;

type CoverRatioId = "4x3" | "3x4" | "16x9" | "1x1";

const COVER_RATIO_TOLERANCE = 0.05;

const COVER_SLOTS: Array<{
  id: CoverRatioId;
  label: string;
  ratioLabel: string;
  ratioValue: number;
  ratio: string;
  maxWidthPx?: number;
  hint: string;
}> = [
  { id: "4x3", label: "横版 4:3", ratioLabel: "4:3", ratioValue: 4 / 3, ratio: "4 / 3", hint: "B站 · 抖音 · 视频号 · 快手" },
  { id: "3x4", label: "竖版 3:4", ratioLabel: "3:4", ratioValue: 3 / 4, ratio: "3 / 4", maxWidthPx: 210, hint: "小红书 · 抖音 · 视频号 · 快手" },
  { id: "16x9", label: "宽屏 16:9", ratioLabel: "16:9", ratioValue: 16 / 9, ratio: "16 / 9", hint: "YouTube · 知乎 · 公众号 · IG" },
  { id: "1x1", label: "方图 1:1", ratioLabel: "1:1", ratioValue: 1, ratio: "1 / 1", maxWidthPx: 240, hint: "动态" },
];

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function formatImageRatio(width: number, height: number): string {
  if (!width || !height) return "未知";
  const d = gcdInt(width, height);
  const rw = Math.round(width / d);
  const rh = Math.round(height / d);
  if (rw <= 24 && rh <= 24) return `${rw}:${rh}`;
  return `${(width / height).toFixed(2)}:1`;
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      URL.revokeObjectURL(objectUrl);
      if (width > 0 && height > 0) resolve({ width, height });
      else reject(new Error("无法识别图片尺寸，请更换有效的图片文件。"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("无法读取图片尺寸，请确认上传的是有效的 PNG / JPG / WebP 图片。"));
    };
    img.src = objectUrl;
  });
}

function validateCoverAspectRatio(
  slotId: string,
  width: number,
  height: number,
): { ok: true } | { ok: false; short: string; message: string } {
  const def = COVER_SLOTS.find((s) => s.id === slotId);
  if (!def || !width || !height) return { ok: true };
  const actual = width / height;
  const relDiff = Math.abs(actual - def.ratioValue) / def.ratioValue;
  if (relDiff <= COVER_RATIO_TOLERANCE) return { ok: true };
  const actualText = formatImageRatio(width, height);
  return {
    ok: false,
    short: `比例不符：当前 ${width}×${height}（约 ${actualText}），要求 ${def.ratioLabel}`,
    message: `封面比例不符：当前图片为 ${width}×${height}（约 ${actualText}），「${def.label}」要求比例为 ${def.ratioLabel}（误差需在 ±5% 内），请裁剪或更换后重试。`,
  };
}

const PLATFORM_COVER_SLOTS: Record<string, CoverRatioId[]> = {
  bilibili: ["4x3"],
  xhs: ["3x4"],
  douyin: ["4x3", "3x4"],
  channels: ["4x3", "3x4"],
  kuaishou: ["4x3", "3x4"],
  zhihu: ["16x9"],
  wechat: ["16x9"],
  youtube: ["16x9"],
  instagram: ["16x9"],
  x: [],
  threads: [],
};

const AI_COPY_STYLES: Array<{
  id: "balanced" | "hook" | "dry_goods" | "story" | "review" | "casual";
  label: string;
}> = [
  { id: "balanced", label: "均衡推荐" },
  { id: "hook", label: "强钩子爆款" },
  { id: "dry_goods", label: "干货教程" },
  { id: "story", label: "故事反转" },
  { id: "review", label: "专业测评" },
  { id: "casual", label: "朋友聊天" },
];

interface PlatformRule {
  hasTitle: boolean;
  titleLabel: string;
  titleMin?: number;
  titleMax?: number;
  bodyLabel: string;
  bodyMax: number;
  bodyRequired?: boolean;
  forbidAngleBrackets?: boolean;
}

const PLATFORM_RULES: Record<string, PlatformRule> = {
  bilibili: { hasTitle: true, titleLabel: "视频标题", titleMax: 80, bodyLabel: "视频简介", bodyMax: 2000 },
  xhs: { hasTitle: true, titleLabel: "笔记标题", titleMax: 20, bodyLabel: "笔记正文", bodyMax: 1000 },
  douyin: { hasTitle: true, titleLabel: "作品标题", titleMax: 30, bodyLabel: "作品描述", bodyMax: 1000 },
  channels: { hasTitle: true, titleLabel: "短标题", titleMin: 6, titleMax: 16, bodyLabel: "视频描述", bodyMax: 1000 },
  kuaishou: { hasTitle: true, titleLabel: "作品标题", titleMax: 30, bodyLabel: "作品描述", bodyMax: 500 },
  zhihu: { hasTitle: true, titleLabel: "视频标题", titleMax: 50, bodyLabel: "视频简介", bodyMax: 2000 },
  wechat: { hasTitle: true, titleLabel: "文章标题", titleMax: 64, bodyLabel: "正文内容", bodyMax: 20000 },
  youtube: { hasTitle: true, titleLabel: "Video Title", titleMax: 100, bodyLabel: "Description", bodyMax: 5000, forbidAngleBrackets: true },
  x: { hasTitle: false, titleLabel: "", bodyLabel: "推文正文", bodyMax: 280, bodyRequired: true },
  instagram: { hasTitle: false, titleLabel: "", bodyLabel: "Caption 配文", bodyMax: 2200, bodyRequired: true },
  threads: { hasTitle: false, titleLabel: "", bodyLabel: "Threads 正文", bodyMax: 500, bodyRequired: true },
};

interface CopyDraft {
  title: string;
  body: string;
  tagsText: string;
  enabled: boolean;
}

function charLen(value: string): number {
  return Array.from(value.trim()).length;
}

function clipChars(value: string, max: number): string {
  const arr = Array.from(value.trim());
  if (arr.length <= max) return value.trim();
  return arr.slice(0, max).join("");
}

function parseTags(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,，、#\n\s]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

function toDateTimeLocal(raw: string | null | undefined): string {
  if (!raw) return "";
  const match = /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})/.exec(raw.trim());
  if (match) return `${match[1]}T${match[2]}`;
  return "";
}

function fmtBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function pct(a: number, b: number, digits = 1): string {
  return b ? `${((a / b) * 100).toFixed(digits)}%` : "–";
}

function fmtN(value: number | null | undefined): string {
  return value == null ? "–" : fmt(value);
}

function inter(metric: LegacyPublishTask["m"]): number {
  if (!metric) return 0;
  return (
    (metric.likes ?? 0) +
    (metric.comments ?? 0) +
    (metric.favorites ?? 0) +
    (metric.shares ?? 0)
  );
}

function formatLogResult(value: string): string {
  if (!value) return "";
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return [parsed.status, parsed.url, parsed.note]
      .filter(Boolean)
      .map(String)
      .join("  ");
  } catch {
    return value;
  }
}

function checkPlatformCopy(
  platform: string,
  draft: CopyDraft,
): { level: "ok" | "warn" | "error"; messages: string[] } {
  const rule = PLATFORM_RULES[platform];
  if (!rule || !draft.enabled) return { level: "ok", messages: [] };
  const errors: string[] = [];
  const warns: string[] = [];
  const name = legacyPlatformName(platform) || platform;
  if (rule.hasTitle && rule.titleMax) {
    const n = charLen(draft.title);
    if (n === 0) errors.push(`${name}${rule.titleLabel}不能为空`);
    else if (n > rule.titleMax)
      errors.push(`${name}${rule.titleLabel}超出 ${rule.titleMax} 字（当前 ${n} 字）`);
    else if (rule.titleMin && n < rule.titleMin)
      warns.push(`${name}${rule.titleLabel}建议 ${rule.titleMin}–${rule.titleMax} 字（当前 ${n} 字）`);
    if (rule.forbidAngleBrackets && /[<>]/.test(draft.title)) {
      errors.push(`${name}标题不能包含 < 或 >`);
    }
  }
  const bn = charLen(draft.body);
  if (bn === 0 && rule.bodyRequired) {
    errors.push(`${name}${rule.bodyLabel}不能为空`);
  } else if (bn > rule.bodyMax) {
    errors.push(`${name}${rule.bodyLabel}超出 ${rule.bodyMax} 字（当前 ${bn} 字）`);
  }
  if (rule.forbidAngleBrackets && /[<>]/.test(draft.body)) {
    errors.push(`${name}简介不能包含 < 或 >`);
  }
  if (errors.length) return { level: "error", messages: [...errors, ...warns] };
  if (warns.length) return { level: "warn", messages: warns };
  return { level: "ok", messages: [] };
}

function ReviewRows({ reviews }: { reviews: LegacyPublishReview[] }) {
  return (
    <Table variant="embedded" compact>
      <TableHeader>
        <TableRow>
          <TableHead>发布后</TableHead>
          <TableHead align="right">全平台播放</TableHead>
          <TableHead align="right">互动率</TableHead>
          <TableHead>上一期同龄</TableHead>
          <TableHead align="right">对比</TableHead>
          <TableHead align="right">期间涨粉</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {reviews.map((review) => {
          const prevViews = review.prev?.views ?? 0;
          const delta =
            review.prev && prevViews
              ? ((review.views - prevViews) / prevViews) * 100
              : null;
          return (
            <TableRow key={review.age}>
              <TableCell>
                第 {review.age} 天
                {review.partial ? (
                  <small className="faint" style={{ marginLeft: 6 }}>
                    进行中
                  </small>
                ) : null}
              </TableCell>
              <TableCell align="right">
                <b>{fmt(review.views)}</b>
              </TableCell>
              <TableCell align="right">{pct(review.ints, review.views, 1)}</TableCell>
              <TableCell className="muted">
                {review.prev
                  ? `${review.prev.nick}（${fmt(review.prev.views)}）`
                  : "–"}
              </TableCell>
              <TableCell align="right">
                {delta == null ? (
                  <span className="faint">–</span>
                ) : (
                  <span
                    className={`ops-delta-pill ${delta >= 0 ? "up" : "down"}`}
                  >
                    {delta >= 0 ? "+" : ""}
                    {delta.toFixed(0)}%
                  </span>
                )}
              </TableCell>
              <TableCell align="right">
                {review.fans > 0 ? `+${fmt(review.fans)}` : fmt(review.fans)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function OperationsEpisodePage({
  id,
  demo = false,
}: {
  id: string;
  demo?: boolean;
}) {
  const navigate = useNavigate();
  const { current: currentPersona } = usePersona();
  const [episode, setEpisode] = useState<LegacyPublishEpisodeDetail | null>(null);
  const [mediaInfo, setMediaInfo] = useState<{
    hasDir: boolean;
    dir: string;
    rootReady: boolean;
    items: PublishEpisodeMediaItem[];
  } | null>(null);
  const [readiness, setReadiness] = useState<PublishEpisodeReadiness | null>(null);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [pickingMedia, setPickingMedia] = useState<{
    kind: "video" | "video_ig" | "subtitle" | "cover";
    slot: string;
    platform?: string;
  } | null>(null);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  const [videoError, setVideoError] = useState("");
  const [videoReloadKey, setVideoReloadKey] = useState(0);
  const [brokenCovers, setBrokenCovers] = useState<Record<string, "fallback" | "error">>({});
  const [coverRatioErrors, setCoverRatioErrors] = useState<Record<string, string>>({});

  // AI copy writer modal state (6 candidate titles + body + tags)
  const [aiOpen, setAiOpen] = useState(false);
  const [aiScope, setAiScope] = useState<string>("common");
  const [aiTopic, setAiTopic] = useState("");
  const [aiStyle, setAiStyle] = useState<
    "balanced" | "hook" | "dry_goods" | "story" | "review" | "casual"
  >("balanced");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiResult, setAiResult] = useState<PublishAiCopyResult | null>(null);
  const [aiHistoryTitles, setAiHistoryTitles] = useState<string[]>([]);
  const [aiSelectedIdx, setAiSelectedIdx] = useState(0);
  const [aiBodyDraft, setAiBodyDraft] = useState("");
  const [aiApplyBody, setAiApplyBody] = useState(true);
  const [aiSelectedTags, setAiSelectedTags] = useState<string[]>([]);
  const [aiApplyTags, setAiApplyTags] = useState(true);

  // Studio editable state
  const [workTitle, setWorkTitle] = useState("");
  const [scheduleVal, setScheduleVal] = useState("");
  const [commonBody, setCommonBody] = useState("");
  const [commonTags, setCommonTags] = useState("");
  const [drafts, setDrafts] = useState<Record<string, CopyDraft>>({});
  const [dirty, setDirty] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("common");

  // Modals (all zero secondary subtitle!)
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewDays, setReviewDays] = useState<1 | 3 | 7>(1);
  const [reviewText, setReviewText] = useState("");
  const [reviewLoading, setReviewLoading] = useState(false);
  const [validation, setValidation] = useState<PublishValidateResult | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [runOnly, setRunOnly] = useState<string[]>([]);
  const [runForce, setRunForce] = useState(false);
  const [runNow, setRunNow] = useState(false);
  const [previewImg, setPreviewImg] = useState<{ src: string; title: string } | null>(null);
  const [taskModal, setTaskModal] = useState<{
    platform: string;
    name: string;
    state: string;
    url: string;
    detail: string;
  } | null>(null);

  const mediaRef = useRef<HTMLElement>(null);
  const copyRef = useRef<HTMLElement>(null);
  const platformsRef = useRef<HTMLElement>(null);
  const fallbackUploadRef = useRef<HTMLInputElement>(null);
  const pickAbortRef = useRef<AbortController | null>(null);
  const fallbackUploadTargetRef = useRef<{
    kind: "video" | "video_ig" | "subtitle" | "cover";
    slot: string;
    platform?: string;
  }>({ kind: "video", slot: "main" });

  const hydrateFromDetail = useCallback((detail: LegacyPublishEpisodeDetail) => {
    setWorkTitle(detail.name);
    setScheduleVal(toDateTimeLocal(detail.schedule));
    const map: Record<string, CopyDraft> = {};
    const taskByPlat = new Map(detail.tasks.map((t) => [t.platform, t]));
    let firstBody = "";
    let firstTags: string[] = [];
    for (const p of PUBLISH_PLATFORMS) {
      const task = taskByPlat.get(p);
      const enabled = Boolean(task && task.state !== "skipped");
      const title = task?.copy?.title || (enabled ? clipChars(detail.name, PLATFORM_RULES[p]?.titleMax ?? 80) : "");
      const body = task?.copy?.body || "";
      const tags = task?.copy?.tags ?? [];
      if (enabled && !firstBody && body) firstBody = body;
      if (enabled && !firstTags.length && tags.length) firstTags = tags;
      map[p] = {
        title,
        body,
        tagsText: tags.join(", "),
        enabled,
      };
    }
    setCommonBody(firstBody);
    setCommonTags(firstTags.join(", "));
    setDrafts(map);
    setDirty(false);
  }, []);

  const load = useCallback(
    async (preserveDrafts = false) => {
      setError("");
      try {
        const [detail, media, ready] = await Promise.all([
          api.publishLegacyEpisode(id),
          api.publishEpisodeMedia(id).catch(() => null),
          api.publishEpisodeReadiness(id).catch(() => null),
        ]);
        setEpisode(detail);
        if (media) setMediaInfo(media);
        if (ready) setReadiness(ready);
        if (!preserveDrafts) {
          hydrateFromDetail(detail);
        }
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    },
    [id, hydrateFromDetail],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const enabledPlatforms = useMemo(
    () => PUBLISH_PLATFORMS.filter((p) => drafts[p]?.enabled),
    [drafts],
  );

  // Switch back to common if active platform tab was disabled
  useEffect(() => {
    if (activeTab !== "common" && !enabledPlatforms.includes(activeTab as PublishPlatform)) {
      setActiveTab("common");
    }
  }, [activeTab, enabledPlatforms]);

  // Real-time client+server merged checklist so users see instant feedback as they type
  const liveChecklist = useMemo<PublishReadinessItem[]>(() => {
    const items: PublishReadinessItem[] = [];
    const mediaItems = mediaInfo?.items ?? [];
    const mainVid = mediaItems.find((m) => m.kind === "video" && m.slot !== "instagram") ?? mediaItems.find((m) => m.kind === "video");
    const coverItems = mediaItems.filter((m) => m.kind === "cover");
    const hasCover = coverItems.length > 0 || (episode?.covers.length ?? 0) > 0;

    if (!workTitle.trim()) {
      items.push({
        id: "title",
        level: "error",
        label: "作品标题为空",
        detail: "请先填写作品标题",
        section: "copy",
      });
    }

    if (enabledPlatforms.length === 0) {
      items.push({
        id: "platforms",
        level: "error",
        label: "未选择发布平台",
        detail: "至少勾选 1 个目标平台",
        section: "platforms",
      });
    } else {
      items.push({
        id: "platforms",
        level: "ok",
        label: `已选 ${enabledPlatforms.length} 个发布平台`,
        detail: enabledPlatforms.map((p) => legacyPlatformName(p)).join("、"),
        section: "platforms",
      });
    }

    if (mainVid) {
      items.push({
        id: "video",
        level: "ok",
        label: "视频成片已就绪",
        detail: `${mainVid.name}（${fmtBytes(mainVid.bytes)}）`,
        section: "media",
      });
    } else {
      items.push({
        id: "video",
        level: "error",
        label: "缺少视频成片",
        detail: "请选择本地 .mp4 / .mov 成片（零拷贝关联）",
        section: "media",
      });
    }

    if (hasCover) {
      items.push({
        id: "cover",
        level: "ok",
        label: "封面图已就绪",
        detail: coverItems.length
          ? coverItems.map((c) => c.slot).join(" / ")
          : `${episode?.covers.length ?? 0} 张`,
        section: "media",
      });
    } else {
      items.push({
        id: "cover",
        level: "warn",
        label: "尚未选择封面图",
        detail: "建议至少关联 4:3 横版或 3:4 竖版封面",
        section: "media",
      });
    }

    let copyErr = 0;
    for (const p of enabledPlatforms) {
      const d = drafts[p];
      if (!d) continue;
      const res = checkPlatformCopy(p, d);
      if (res.level === "error") {
        copyErr += 1;
        items.push({
          id: `copy-${p}`,
          level: "error",
          label: `${legacyPlatformName(p)}文案待修正`,
          detail: res.messages[0] ?? "",
          section: "copy",
          platform: p,
        });
      } else if (res.level === "warn") {
        items.push({
          id: `copy-${p}`,
          level: "warn",
          label: `${legacyPlatformName(p)}文案提示`,
          detail: res.messages[0] ?? "",
          section: "copy",
          platform: p,
        });
      }
    }
    if (copyErr === 0 && enabledPlatforms.length > 0 && workTitle.trim()) {
      items.push({
        id: "copy-ok",
        level: "ok",
        label: "各平台文案校验通过",
        detail: "标题与正文字数均符合平台限制",
        section: "copy",
      });
    }

    if (readiness) {
      if (readiness.pluginInstalled) {
        items.push({
          id: "plugin",
          level: "ok",
          label: "麦田发布助手已启用",
          detail: "可自动在专用 Chrome 填写表单",
          section: "system",
        });
      } else {
        items.push({
          id: "plugin",
          level: "error",
          label: "尚未启用麦田发布助手",
          detail: readiness.builtinPluginAvailable
            ? "点击右侧按钮即可 1 秒启用内置插件"
            : "请前往「系统与集成」启用插件",
          section: "system",
        });
      }
    }
    return items;
  }, [mediaInfo, episode, workTitle, enabledPlatforms, drafts, readiness]);

  const blockingItems = useMemo(
    () => liveChecklist.filter((i) => i.level === "error"),
    [liveChecklist],
  );
  const isReadyToPublish = blockingItems.length === 0;

  const updateDraft = (platform: string, patch: Partial<CopyDraft>) => {
    setDrafts((prev) => {
      const curr = prev[platform] ?? {
        title: "",
        body: "",
        tagsText: "",
        enabled: true,
      };
      return { ...prev, [platform]: { ...curr, ...patch } };
    });
    setDirty(true);
  };

  const togglePlatform = (platform: PublishPlatform) => {
    const curr = drafts[platform];
    const nextEnabled = !curr?.enabled;
    const rule = PLATFORM_RULES[platform];
    updateDraft(platform, {
      enabled: nextEnabled,
      ...(nextEnabled && !curr?.title && rule?.hasTitle
        ? { title: clipChars(workTitle, rule.titleMax ?? 80) }
        : {}),
      ...(nextEnabled && !curr?.body && commonBody
        ? { body: clipChars(commonBody, rule?.bodyMax ?? 1000) }
        : {}),
      ...(nextEnabled && !curr?.tagsText && commonTags
        ? { tagsText: commonTags }
        : {}),
    });
  };

  const syncCommonToAll = () => {
    if (!workTitle.trim() && !commonBody.trim()) {
      setError("请先填写通用标题或正文后再同步");
      return;
    }
    setDrafts((prev) => {
      const next = { ...prev };
      for (const p of enabledPlatforms) {
        const rule = PLATFORM_RULES[p];
        const curr = next[p] ?? { title: "", body: "", tagsText: "", enabled: true };
        const cleanTitle = rule?.forbidAngleBrackets
          ? workTitle.replace(/[<>]/g, "")
          : workTitle;
        const cleanBodyBase = commonBody.trim() || workTitle.trim();
        const cleanBody = rule?.forbidAngleBrackets
          ? cleanBodyBase.replace(/[<>]/g, "")
          : cleanBodyBase;
        next[p] = {
          ...curr,
          title:
            rule?.hasTitle && rule.titleMax
              ? clipChars(cleanTitle, rule.titleMax)
              : curr.title,
          body: rule ? clipChars(cleanBody, rule.bodyMax) : cleanBody,
          tagsText: commonTags || curr.tagsText,
        };
      }
      return next;
    });
    setDirty(true);
    setNotice(`已按各平台字数规则同步到 ${enabledPlatforms.length} 个平台（记得点击「保存修改」）`);
  };

  const saveAllCopy = async (silent = false): Promise<boolean> => {
    if (!workTitle.trim()) {
      setError("作品标题不能为空");
      return false;
    }
    setSaving(true);
    setError("");
    try {
      const platformsPatch: Record<
        string,
        { title?: string; body?: string; tags?: string[]; skip?: boolean }
      > = {};
      for (const p of PUBLISH_PLATFORMS) {
        const d = drafts[p];
        if (!d) continue;
        const existed = episode?.tasks.some((t) => t.platform === p);
        if (!d.enabled && !existed) continue;
        platformsPatch[p] = {
          title: d.title,
          body: d.body,
          tags: parseTags(d.tagsText),
          skip: !d.enabled,
        };
      }
      const res = await api.updatePublishEpisodeCopy(id, {
        name: workTitle.trim(),
        schedule: scheduleVal.trim() ? scheduleVal.trim() : null,
        platforms: platformsPatch,
      });
      if (res.episode) setEpisode(res.episode);
      if (res.readiness) setReadiness(res.readiness);
      setDirty(false);
      if (!silent) setNotice("已保存作品信息与各平台文案");
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const jumpToIssue = (item: PublishReadinessItem) => {
    setReadinessOpen(false);
    if (item.id === "cover") {
      copyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (item.section === "media") {
      mediaRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (item.section === "copy") {
      setActiveTab(item.platform || "common");
      copyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (item.section === "platforms") {
      platformsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    navigate("/system?tab=browser");
  };

  const enableBuiltinPlugin = async () => {
    setBusy(true);
    setError("");
    try {
      await api.publishUseBuiltinPlugin();
      await load(true);
      setNotice("已一键启用内置麦田发布助手");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const triggerBrowserUpload = (
    kind: "video" | "video_ig" | "subtitle" | "cover",
    slot = "4x3",
    platform?: string,
    force = false,
  ) => {
    const input = fallbackUploadRef.current;
    if (!input || demo || (busy && !force)) return;
    fallbackUploadTargetRef.current = { kind, slot, platform };
    input.accept =
      kind === "cover"
        ? "image/png,image/jpeg,image/webp,image/avif,image/gif"
        : kind === "subtitle"
          ? ".srt,.vtt"
          : "video/mp4,video/quicktime,.mp4,.mov,.m4v,.mkv,.webm";
    input.value = "";
    input.click();
  };

  const cancelPendingPicker = async (openBrowserAfter = false) => {
    const target = pickingMedia;
    pickAbortRef.current?.abort();
    pickAbortRef.current = null;
    await api.cancelSystemPathPick().catch(() => undefined);
    setPickingMedia(null);
    setUploadProgress("");
    setBusy(false);
    if (openBrowserAfter && target) {
      triggerBrowserUpload(target.kind, target.slot, target.platform, true);
    }
  };

  const handlePickLocalMedia = async (
    kind: "video" | "video_ig" | "subtitle" | "cover",
    slot = "4x3",
    platform?: string,
  ) => {
    if (demo) return;
    // Small assets (covers & subtitles): open browser's native file chooser instantly (<10ms, guaranteed foreground).
    if (kind === "cover" || kind === "subtitle") {
      if (busy) return;
      triggerBrowserUpload(kind, slot, platform);
      return;
    }
    // If a stale OS picker is still hanging, cancel it first so the user is never stuck.
    if (pickingMedia) {
      await cancelPendingPicker(false);
    } else if (busy) {
      return;
    }
    const title =
      kind === "video"
        ? "选择本地视频成片（零拷贝关联）"
        : "选择 Instagram 专用视频（零拷贝关联）";
    const filters = [
      { name: "视频文件", extensions: ["mp4", "mov", "m4v", "mkv", "webm"] },
    ];
    const controller = new AbortController();
    pickAbortRef.current = controller;
    setPickingMedia({ kind, slot, platform });
    setBusy(true);
    setError("");
    setUploadProgress("正在打开系统文件窗口…");
    const slowHintTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setUploadProgress("等待系统文件窗口选择（如未弹出请看任务栏）");
      }
    }, 1800);
    let fallbackToBrowser = false;
    try {
      const picked = await api.pickSystemPath(
        { mode: "file", title, filters },
        controller.signal,
      );
      if (controller.signal.aborted || picked.cancelled || !picked.path) return;
      setPickingMedia(null);
      setUploadProgress("正在零拷贝关联…");
      const res = await api.linkPublishEpisodeMedia(id, {
        path: picked.path,
        kind,
        slot,
        ...(platform ? { platform } : {}),
      });
      setMediaInfo((prev) => ({
        hasDir: true,
        dir: res.dir,
        rootReady: prev?.rootReady ?? true,
        items: res.items,
      }));
      setVideoError("");
      await load(true);
      const baseName = picked.path.split(/[\\/]/).pop() || res.linked;
      const modeTip =
        res.mode === "hardlink"
          ? "零拷贝硬链接"
          : res.mode === "symlink"
            ? "零拷贝符号链接"
            : "零拷贝直接引用";
      setNotice(`已秒速关联：${baseName}（${modeTip}，不占额外硬盘）`);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof ApiError && reason.status === 409) {
        // Stale picker on server: reset cleanly and inform user.
        await api.cancelSystemPathPick().catch(() => undefined);
        setError("检测到上次系统窗口未关闭，已自动重置，请再点一次或改用浏览器上传");
      } else if (
        reason instanceof ApiError &&
        (reason.status === 403 || reason.status === 501)
      ) {
        fallbackToBrowser = true;
      } else {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      window.clearTimeout(slowHintTimer);
      if (pickAbortRef.current === controller) pickAbortRef.current = null;
      setPickingMedia(null);
      setUploadProgress("");
      setBusy(false);
    }
    if (fallbackToBrowser) {
      triggerBrowserUpload(kind, slot, platform, true);
    }
  };

  const handleUploadMedia = async (
    file: File | undefined,
    kind: "video" | "video_ig" | "subtitle" | "cover",
    slot = "4x3",
    platform?: string,
  ) => {
    if (!file || demo) return;
    const coverKey = platform ? `cover:${platform}:${slot}` : `cover:common:${slot}`;
    if (kind === "cover") {
      try {
        const dims = await readImageDimensions(file);
        const check = validateCoverAspectRatio(slot, dims.width, dims.height);
        if (!check.ok) {
          setCoverRatioErrors((prev) => ({ ...prev, [coverKey]: check.short }));
          toast.error(check.message, { duration: 6500 });
          return;
        }
        setCoverRatioErrors((prev) => {
          if (!(coverKey in prev)) return prev;
          const next = { ...prev };
          delete next[coverKey];
          return next;
        });
      } catch (reason) {
        const msg = reason instanceof Error ? reason.message : String(reason);
        setCoverRatioErrors((prev) => ({ ...prev, [coverKey]: msg }));
        toast.error(msg, { duration: 6500 });
        return;
      }
    }
    setBusy(true);
    setError("");
    setUploadProgress(`正在上传 ${file.name} (0%)…`);
    try {
      const res = await api.uploadPublishEpisodeMedia(
        id,
        file,
        kind,
        slot,
        (progress) => setUploadProgress(`正在上传 ${file.name} (${progress}%)…`),
        platform,
      );
      setMediaInfo((prev) => ({
        hasDir: true,
        dir: res.dir,
        rootReady: prev?.rootReady ?? true,
        items: res.items,
      }));
      if (kind === "video") setVideoError("");
      if (kind === "cover") {
        setBrokenCovers({});
        setCoverRatioErrors((prev) => {
          if (!(coverKey in prev)) return prev;
          const next = { ...prev };
          delete next[coverKey];
          return next;
        });
      }
      await load(true);
      setNotice(
        platform
          ? `已设置${legacyPlatformName(platform)}独立封面：${file.name}`
          : `已导入：${file.name}`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setUploadProgress("");
      setBusy(false);
    }
  };

  const handleDeleteMedia = async (item: PublishEpisodeMediaItem, skipConfirm = false) => {
    const isLinked = item.mode && item.mode !== "copy";
    if (!skipConfirm) {
      const promptText = item.platform
        ? `确定恢复「${legacyPlatformName(item.platform)} · ${item.slot}」继承通用封面？\n仅移除工作台内的独立封面关联，不会删除电脑原图。`
        : isLinked
          ? `确定取消关联「${item.name}」？\n仅移除工作台关联，不会删除电脑上的原文件。`
          : `确定移除素材「${item.name}」？\n仅移除工作台内的文件，不会影响外部原文件。`;
      if (!window.confirm(promptText)) return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await api.deletePublishEpisodeMedia(id, item.rel);
      setMediaInfo((prev) => (prev ? { ...prev, items: res.items } : prev));
      if (item.kind === "cover") {
        setBrokenCovers({});
        setCoverRatioErrors({});
      }
      await load(true);
      setNotice(
        item.platform
          ? `已恢复${legacyPlatformName(item.platform)}继承通用封面`
          : isLinked
            ? `已取消关联：${item.name}（原文件保留）`
            : `已移除素材：${item.name}`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const handleDragLeaveSafe = (event: DragEvent<HTMLElement>, key: string) => {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDragTarget((prev) => (prev === key ? null : prev));
  };

  const handleDrop = (
    event: DragEvent<HTMLElement>,
    kind: "video" | "cover",
    slot = "4x3",
    platform?: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setDragTarget(null);
    if (demo || busy) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void handleUploadMedia(file, kind, slot, platform);
  };

  const openAiWriter = (scope?: string) => {
    const targetScope = scope ?? activeTab;
    setAiScope(targetScope);
    const seedTitle =
      targetScope === "common"
        ? workTitle.trim()
        : drafts[targetScope]?.title?.trim() || workTitle.trim();
    const isAutoDateTitle = /^\d{4}-\d{2}-\d{2}\s*#\d+$/.test(seedTitle);
    const seedBody =
      targetScope === "common"
        ? commonBody.trim()
        : drafts[targetScope]?.body?.trim() || commonBody.trim();
    if (!aiTopic.trim()) {
      setAiTopic(
        [!isAutoDateTitle ? seedTitle : "", seedBody.slice(0, 240)]
          .filter(Boolean)
          .join("\n"),
      );
    }
    setAiError("");
    setAiOpen(true);
  };

  const runAiGenerate = async (regenerate = false) => {
    setAiLoading(true);
    setAiError("");
    const currentTitleForScope =
      aiScope === "common" ? workTitle : drafts[aiScope]?.title || workTitle;
    const currentBodyForScope =
      aiScope === "common" ? commonBody : drafts[aiScope]?.body || commonBody;
    const currentTagsForScope = parseTags(
      aiScope === "common" ? commonTags : drafts[aiScope]?.tagsText || commonTags,
    );
    const exclude = regenerate
      ? [...new Set([...aiHistoryTitles, ...(aiResult?.titles.map((t) => t.text) ?? [])])]
      : [];
    try {
      const res = await api.generatePublishEpisodeAiCopy(id, {
        platform: aiScope,
        topic: aiTopic.trim(),
        currentTitle: currentTitleForScope,
        currentBody: currentBodyForScope,
        currentTags: currentTagsForScope,
        style: aiStyle,
        personaId: currentPersona?.id,
        count: 6,
        excludeTitles: exclude.slice(-24),
      });
      setAiResult(res);
      setAiSelectedIdx(0);
      setAiBodyDraft(res.body);
      setAiSelectedTags(res.tags);
      setAiHistoryTitles((prev) =>
        [...new Set([...(regenerate ? prev : []), ...res.titles.map((t) => t.text)])].slice(-24),
      );
    } catch (reason) {
      setAiError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAiLoading(false);
    }
  };

  const applyAiSelection = (mode: "title_only" | "scope" | "sync_all", titleIndex?: number) => {
    if (!aiResult) return;
    const idx = titleIndex ?? aiSelectedIdx;
    const chosenTitle = aiResult.titles[idx]?.text ?? "";
    const chosenBody = aiApplyBody ? aiBodyDraft.trim() : "";
    const chosenTags = aiApplyTags ? aiSelectedTags.join(", ") : "";

    if (aiScope === "common" || mode === "sync_all") {
      if (chosenTitle) setWorkTitle(chosenTitle);
      if (mode !== "title_only") {
        if (aiApplyBody && chosenBody) setCommonBody(chosenBody);
        if (aiApplyTags && aiSelectedTags.length) setCommonTags(chosenTags);
      }
      if (mode === "sync_all") {
        const nextTitle = chosenTitle || workTitle;
        const nextBodyBase = (aiApplyBody && chosenBody) || commonBody.trim() || nextTitle.trim();
        const nextTagsText = (aiApplyTags && chosenTags) || commonTags;
        setDrafts((prev) => {
          const next = { ...prev };
          for (const p of enabledPlatforms) {
            const rule = PLATFORM_RULES[p];
            const curr = next[p] ?? { title: "", body: "", tagsText: "", enabled: true };
            const cleanTitle = rule?.forbidAngleBrackets
              ? nextTitle.replace(/[<>]/g, "")
              : nextTitle;
            const cleanBody = rule?.forbidAngleBrackets
              ? nextBodyBase.replace(/[<>]/g, "")
              : nextBodyBase;
            next[p] = {
              ...curr,
              title:
                rule?.hasTitle && rule.titleMax
                  ? clipChars(cleanTitle, rule.titleMax)
                  : curr.title,
              body: rule ? clipChars(cleanBody, rule.bodyMax) : cleanBody,
              tagsText: nextTagsText || curr.tagsText,
            };
          }
          return next;
        });
        setNotice(`已填入并按字数规则同步到 ${enabledPlatforms.length} 个平台（记得点「保存文案」）`);
      } else {
        setNotice(
          mode === "title_only"
            ? `已选用标题：${chosenTitle}`
            : "已将 AI 生成的标题与文案填入通用栏（记得点「保存文案」）",
        );
      }
      setDirty(true);
      setAiOpen(false);
      return;
    }

    const rule = PLATFORM_RULES[aiScope];
    const patch: Partial<CopyDraft> = {};
    if (chosenTitle) {
      if (rule?.hasTitle && rule.titleMax) {
        patch.title = clipChars(
          rule.forbidAngleBrackets ? chosenTitle.replace(/[<>]/g, "") : chosenTitle,
          rule.titleMax,
        );
      } else if (mode === "title_only") {
        const prevBody = drafts[aiScope]?.body ?? "";
        patch.body = clipChars(
          prevBody ? `${chosenTitle}\n\n${prevBody}` : chosenTitle,
          rule?.bodyMax ?? 1000,
        );
      }
    }
    if (mode !== "title_only") {
      if (aiApplyBody && chosenBody) {
        patch.body = clipChars(
          rule?.forbidAngleBrackets ? chosenBody.replace(/[<>]/g, "") : chosenBody,
          rule?.bodyMax ?? 2000,
        );
      }
      if (aiApplyTags && aiSelectedTags.length) {
        patch.tagsText = chosenTags;
      }
    }
    updateDraft(aiScope, patch);
    setActiveTab(aiScope);
    setNotice(`已应用到${legacyPlatformName(aiScope)}（记得点「保存文案」）`);
    setAiOpen(false);
  };

  const handleClickStartPublish = async () => {
    if (demo) {
      setNotice("演示模式不连接真实平台，关闭演示后即可自动填表发布");
      return;
    }
    if (!isReadyToPublish) {
      setReadinessOpen(true);
      return;
    }
    if (dirty) {
      const ok = await saveAllCopy(true);
      if (!ok) return;
    }
    const candidates = enabledPlatforms.filter((p) => {
      const t = episode?.tasks.find((task) => task.platform === p);
      return !t || t.state !== "published";
    });
    setRunOnly(candidates.length ? candidates : [...enabledPlatforms]);
    setRunForce(false);
    setRunNow(false);
    setRunOpen(true);
  };

  const submitRunFill = async () => {
    const dir = episode?.dir || mediaInfo?.dir;
    if (!dir) {
      setError("作品目录尚未生成，请先保存文案或上传视频");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const only =
        runOnly.length > 0 && runOnly.length < enabledPlatforms.length
          ? runOnly
          : null;
      const result = await api.publishRun(dir, {
        only,
        force: runForce,
        now: runNow,
      });
      setRunOpen(false);
      await load(true);
      setNotice(
        result.started.length
          ? `已开始自动填表：${result.started.map((p) => legacyPlatformName(p)).join("、")}`
          : "本轮没有需要上传的平台",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runMatchAccountLinks = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.publishMatchAccountLinks();
      await load(true);
      setNotice(
        res.matched
          ? `已从账号作品自动匹配回填 ${res.matched} 条发布链接`
          : "暂未找到标题与发布时间匹配的未关联账号作品",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runSync = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await api.publishSyncEpisode(id);
      await load(true);
      setNotice(result.changed ? "已同步最新链接与状态" : "链接与状态暂无变化");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runMetrics = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await api.publishCollectEpisodeMetrics(id);
      await load(true);
      setNotice(`已采集 ${result.collected} 个平台，合计播放 ${fmt(result.total)}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runValidate = async () => {
    if (dirty) {
      const ok = await saveAllCopy(true);
      if (!ok) return;
    }
    setBusy(true);
    setError("");
    try {
      setValidation(await api.publishValidateEpisode(id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const loadReviewText = async (days: 1 | 3 | 7) => {
    setReviewOpen(true);
    setReviewDays(days);
    setReviewLoading(true);
    setError("");
    try {
      const res = await api.publishEpisodeReview(id, days);
      setReviewText(res.text);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setReviewLoading(false);
    }
  };

  const pushReviewToFeishu = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.sendPublishEpisodeReview(id, reviewDays, true);
      setReviewText(res.text);
      setNotice(`第 ${reviewDays} 天复盘已推送至飞书`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveTaskModal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!taskModal) return;
    setBusy(true);
    setError("");
    try {
      await api.updatePublishTask(id, taskModal.platform, {
        state: taskModal.state,
        detail: taskModal.detail.trim() || `状态更新为 ${taskModal.state}`,
        url: taskModal.url.trim() || null,
        ...(taskModal.state === "published"
          ? { publishedAt: new Date().toISOString() }
          : {}),
      });
      setTaskModal(null);
      await load(true);
      setNotice(`已更新「${taskModal.name}」状态`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const submitOverseas = async (task: LegacyPublishTask) => {
    if (
      !window.confirm(
        `确认手动补交「${task.name}」？（将提交专用 Chrome 中已填好的上传页）`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const res = await api.publishSubmit(id, task.platform);
      await load(true);
      setNotice(`${task.name}：${res.state}${res.detail ? `（${res.detail}）` : ""}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const removeEpisode = async () => {
    if (
      !window.confirm(
        `确认删除作品「${episode?.name ?? id}」？\n仅移除软件内的发布记录，本地视频文件会保留。`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api.deletePublishEpisode(id);
      navigate("/publishing");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };

  const series = useMemo<LegacyLinePoint[]>(() => {
    if (!episode) return [];
    return episode.platforms
      .map((platform) => ({
        platform,
        name: legacyPlatformName(platform),
        pts: episode.samples
          .filter((s) => s.platform === platform && s.views != null)
          .map((s) => [Date.parse(`${s.ts}:00Z`), s.views as number] as [number, number]),
      }))
      .filter((item) => item.pts.length)
      .sort((a, b) => b.pts[b.pts.length - 1]![1] - a.pts[a.pts.length - 1]![1]);
  }, [episode]);

  if (error && !episode) {
    return (
      <div className="ops-panel ops-empty-hero">
        <h3>加载作品失败</h3>
        <p>{error}</p>
        <div className="ops-empty-actions">
          <Button onClick={() => navigate("/publishing")}>返回发布中心</Button>
          <Button variant="primary" onClick={() => void load(false)}>
            重试
          </Button>
        </div>
      </div>
    );
  }

  if (!episode) {
    return (
      <div className="ops-panel ops-empty-hero">
        <p>正在加载上传台…</p>
      </div>
    );
  }

  const activeTasks = episode.tasks.filter((t) => t.state !== "skipped");
  const publishedTasks = activeTasks.filter((t) => t.state === "published");
  const todoTasks = activeTasks.filter((t) =>
    ["awaiting_user", "filled"].includes(t.state),
  );
  const failedTasks = activeTasks.filter((t) =>
    ["failed", "not_logged_in"].includes(t.state),
  );
  const scheduledTasks = activeTasks.filter((t) => t.state === "scheduled");

  // 严格按生命周期控制按钮显隐！未发布前绝不展示「取链接」「采数据」「数据大表」
  const hasSyncable = activeTasks.some((t) =>
    ["awaiting_user", "filled", "scheduled", "published"].includes(t.state),
  );
  const hasAnyLink = activeTasks.some((t) => /^https?:\/\//i.test(t.url));
  const canCollectMetrics = hasAnyLink || publishedTasks.length > 0;
  const hasPublishedOrData =
    publishedTasks.length > 0 ||
    episode.views > 0 ||
    episode.samples.length > 0 ||
    episode.reviews.length > 0;

  const stageBadge = (() => {
    if (failedTasks.length) return { state: "failed", label: `${failedTasks.length} 家异常` };
    if (todoTasks.length) return { state: "awaiting_user", label: `${todoTasks.length} 家等你点发布` };
    if (activeTasks.length > 0 && publishedTasks.length === activeTasks.length) {
      return { state: "published", label: "全部已发布" };
    }
    if (publishedTasks.length > 0) {
      return { state: "published", label: `已发布 ${publishedTasks.length}/${activeTasks.length}` };
    }
    if (scheduledTasks.length > 0) return { state: "scheduled", label: "已定时" };
    return isReadyToPublish
      ? { state: "ok", label: "已就绪 · 待发布" }
      : { state: "planned", label: `准备中 · 待补 ${blockingItems.length} 项` };
  })();

  const mediaItems = mediaInfo?.items ?? [];
  const mainVideo =
    mediaItems.find((m) => m.kind === "video" && m.rel === "成片.mp4") ??
    mediaItems.find((m) => m.kind === "video" && m.slot !== "instagram") ??
    mediaItems.find((m) => m.kind === "video") ??
    null;
  const igVideo = mediaItems.find((m) => m.kind === "video" && m.slot === "instagram") ?? null;
  const subtitleFile = mediaItems.find((m) => m.kind === "subtitle") ?? null;
  const commonCoverBySlot = new Map<string, PublishEpisodeMediaItem>();
  const platformCoverByKey = new Map<string, PublishEpisodeMediaItem>();
  for (const item of mediaItems) {
    if (item.kind !== "cover") continue;
    if (item.platform) {
      const key = `${item.platform}:${item.slot}`;
      if (!platformCoverByKey.has(key)) platformCoverByKey.set(key, item);
    } else if (!commonCoverBySlot.has(item.slot)) {
      commonCoverBySlot.set(item.slot, item);
    }
  }
  const anyPosterCover =
    commonCoverBySlot.get("16x9") ??
    commonCoverBySlot.get("4x3") ??
    commonCoverBySlot.get("3x4") ??
    mediaItems.find((m) => m.kind === "cover") ??
    null;

  // Dynamically compute which cover ratios are needed by currently enabled platforms
  const platformsByRatio = new Map<CoverRatioId, string[]>();
  for (const s of COVER_SLOTS) platformsByRatio.set(s.id, []);
  for (const p of enabledPlatforms) {
    for (const r of PLATFORM_COVER_SLOTS[p] ?? []) {
      platformsByRatio.get(r)?.push(legacyPlatformName(p));
    }
  }
  const activeCommonCoverSlots = COVER_SLOTS.filter(
    (s) => (platformsByRatio.get(s.id)?.length ?? 0) > 0,
  );

  const renderCoverCard = (
    slot: (typeof COVER_SLOTS)[number],
    opts: { platform?: string; usageHint: string },
  ) => {
    const plat = opts.platform;
    const overrideFile = plat ? platformCoverByKey.get(`${plat}:${slot.id}`) : undefined;
    const commonFile = commonCoverBySlot.get(slot.id);
    const activeFile = plat ? (overrideFile ?? commonFile) : commonFile;
    const isOverride = Boolean(plat && overrideFile);
    const isInherited = Boolean(plat && !overrideFile && (commonFile || episode.covers.includes(slot.id)));

    const dragKey = plat ? `cover:${plat}:${slot.id}` : `cover:common:${slot.id}`;
    const ratioErr = coverRatioErrors[dragKey];
    const coverVer = episode.coverVer ? `&v=${encodeURIComponent(episode.coverVer)}` : "";
    const legacyCoverFallback = `/api/publish/episodes/${encodeURIComponent(episode.id)}/cover?k=${encodeURIComponent(isOverride ? `${plat}:${slot.id}` : slot.id)}${coverVer}`;
    const primarySrc = activeFile
      ? api.publishEpisodeMediaFileUrl(id, activeFile.rel, activeFile.updatedAt)
      : episode.covers.includes(slot.id)
        ? legacyCoverFallback
        : "";
    const brokenState = brokenCovers[dragKey];
    const imgSrc =
      brokenState === "fallback"
        ? legacyCoverFallback
        : brokenState === "error"
          ? ""
          : primarySrc;

    return (
      <div
        key={dragKey}
        className={`pub-cover-card${imgSrc ? " has-img" : ""}${isOverride ? " is-override" : ""}${ratioErr ? " is-ratio-error" : ""}${dragTarget === dragKey ? " is-drag" : ""}`}
        onDragEnter={(e) => {
          e.preventDefault();
          if (!demo) setDragTarget(dragKey);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!demo && dragTarget !== dragKey) setDragTarget(dragKey);
        }}
        onDragLeave={(e) => handleDragLeaveSafe(e, dragKey)}
        onDrop={(e) => handleDrop(e, "cover", slot.id, plat)}
      >
        <div className="pub-cover-frame-wrap">
          <div
            className="pub-cover-frame"
            style={{
              width: "100%",
              maxWidth: slot.maxWidthPx,
              aspectRatio: slot.ratio,
            }}
          >
            {dragTarget === dragKey ? (
              <div className="pub-drag-overlay">
                <UploadSimpleIcon size={22} />
                <span>松开上传（要求 {slot.ratioLabel}）</span>
              </div>
            ) : null}
            {imgSrc ? (
              <>
                <img
                  key={imgSrc}
                  src={imgSrc}
                  alt={`${plat ? `${legacyPlatformName(plat)} ` : ""}${slot.label}`}
                  onClick={() =>
                    setPreviewImg({
                      src: imgSrc,
                      title: `${plat ? `${legacyPlatformName(plat)} · ` : "通用 · "}封面 ${slot.label}`,
                    })
                  }
                  onLoad={(e) => {
                    const nw = e.currentTarget.naturalWidth;
                    const nh = e.currentTarget.naturalHeight;
                    const check = validateCoverAspectRatio(slot.id, nw, nh);
                    setCoverRatioErrors((prev) => {
                      if (check.ok) {
                        if (!(dragKey in prev)) return prev;
                        const next = { ...prev };
                        delete next[dragKey];
                        return next;
                      }
                      if (prev[dragKey] === check.short) return prev;
                      return { ...prev, [dragKey]: check.short };
                    });
                  }}
                  onError={() => {
                    setBrokenCovers((prev) => {
                      const curr = prev[dragKey];
                      if (!curr && primarySrc !== legacyCoverFallback) {
                        return { ...prev, [dragKey]: "fallback" };
                      }
                      return { ...prev, [dragKey]: "error" };
                    });
                  }}
                />
                <div className="pub-cover-overlay">
                  <button
                    type="button"
                    title="放大查看"
                    onClick={() =>
                      setPreviewImg({
                        src: imgSrc,
                        title: `${plat ? `${legacyPlatformName(plat)} · ` : "通用 · "}封面 ${slot.label}`,
                      })
                    }
                  >
                    <MagnifyingGlassPlusIcon size={16} />
                  </button>
                  {!demo ? (
                    <button
                      type="button"
                      title={plat ? `单独更换${legacyPlatformName(plat)}封面` : "更换封面"}
                      disabled={busy}
                      onClick={() => void handlePickLocalMedia("cover", slot.id, plat)}
                    >
                      <UploadSimpleIcon size={16} />
                    </button>
                  ) : null}
                  {!demo && (plat ? overrideFile : commonFile) ? (
                    <button
                      type="button"
                      title={plat ? "恢复继承通用封面" : "移除封面"}
                      onClick={() => void handleDeleteMedia((plat ? overrideFile : commonFile)!)}
                    >
                      {plat ? <ArrowCounterClockwiseIcon size={15} /> : <TrashIcon size={15} />}
                    </button>
                  ) : null}
                </div>
              </>
            ) : brokenState === "error" ? (
              <button
                type="button"
                className="pub-cover-broken"
                onClick={() => {
                  setBrokenCovers((prev) => {
                    const next = { ...prev };
                    delete next[dragKey];
                    return next;
                  });
                  void load(true);
                }}
              >
                <WarningCircleIcon size={20} />
                <span>图片加载失败，点此重试</span>
              </button>
            ) : (
              <button
                type="button"
                className="pub-cover-empty"
                disabled={demo || busy}
                onClick={() => void handlePickLocalMedia("cover", slot.id, plat)}
              >
                <ImageIcon size={26} weight="duotone" />
                <span>{demo ? "暂无封面" : "点击选择或拖入封面"}</span>
                <small style={{ fontSize: 10.5, opacity: 0.78 }}>要求比例 {slot.ratioLabel}</small>
              </button>
            )}
          </div>
        </div>
        <div className="pub-cover-info">
          <div className="pub-cover-meta-row">
            <strong>{slot.label}</strong>
            {isOverride ? (
              <span className="pub-cover-tag is-override">独立</span>
            ) : isInherited ? (
              <span className="pub-cover-tag is-inherit">通用</span>
            ) : null}
          </div>
          <small title={opts.usageHint}>{opts.usageHint}</small>
          {ratioErr ? (
            <div className="pub-cover-ratio-error" role="alert">
              <WarningCircleIcon size={13} weight="fill" />
              <span>{ratioErr}</span>
            </div>
          ) : null}
          {!demo && isOverride && overrideFile ? (
            <button
              type="button"
              className="pub-cover-restore"
              disabled={busy}
              onClick={() => void handleDeleteMedia(overrideFile, true)}
            >
              <ArrowCounterClockwiseIcon size={11} />
              恢复通用
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const orderedTasks = [
    ...episode.platforms.flatMap((p) => episode.tasks.filter((t) => t.platform === p)),
    ...episode.tasks.filter((t) => !episode.platforms.includes(t.platform)),
  ];

  const activePlatformRule = activeTab !== "common" ? PLATFORM_RULES[activeTab] : null;
  const activePlatformDraft = activeTab !== "common" ? drafts[activeTab] : null;
  const activePlatformTask =
    activeTab !== "common"
      ? episode.tasks.find((t) => t.platform === activeTab)
      : undefined;

  return (
    <div className="ops-page pub-studio">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />

      {/* ── 顶部简洁动作栏（按阶段动态显隐按钮） ───────────────────────────── */}
      <header className="ops-panel pub-studio-topbar">
        <div className="pub-studio-topbar-left">
          <Button size="sm" variant="ghost" onClick={() => navigate("/publishing")}>
            <ArrowLeftIcon size={15} />
            发布中心
          </Button>
          <span className="pub-studio-divider" aria-hidden="true" />
          <h1 className="pub-studio-title" title={workTitle || episode.name}>
            {workTitle || episode.name}
          </h1>
          <StatusChip state={stageBadge.state} label={stageBadge.label} />
          {dirty ? <span className="pub-dirty-tag">未保存</span> : null}
        </div>

        <div className="pub-studio-topbar-actions">
          {dirty ? (
            <Button
              size="sm"
              disabled={saving || busy}
              onClick={() => void saveAllCopy(false)}
            >
              <FloppyDiskIcon size={14} weight="duotone" />
              {saving ? "保存中…" : "保存修改"}
            </Button>
          ) : null}

          {hasPublishedOrData ? (
            <Button size="sm" onClick={() => setAnalyticsOpen(true)}>
              <ChartLineUpIcon size={14} weight="duotone" />
              数据与走势
            </Button>
          ) : null}

          {!demo && hasSyncable ? (
            <Button size="sm" disabled={busy} onClick={() => void runSync()}>
              <ArrowsClockwiseIcon size={14} />
              同步链接
            </Button>
          ) : null}

          {!demo && canCollectMetrics ? (
            <Button size="sm" disabled={busy} onClick={() => void runMetrics()}>
              采集数据
            </Button>
          ) : null}

          {publishedTasks.length < activeTasks.length || activeTasks.length === 0 ? (
            <Button
              size="sm"
              variant="primary"
              disabled={busy || saving}
              className={!isReadyToPublish && !demo ? "pub-btn-incomplete" : undefined}
              onClick={() => void handleClickStartPublish()}
            >
              {isReadyToPublish || demo ? (
                <>
                  <PlayIcon size={14} weight="fill" />
                  开始发布
                </>
              ) : (
                <>
                  <WarningCircleIcon size={14} weight="fill" />
                  待补 {blockingItems.length} 项
                </>
              )}
            </Button>
          ) : null}

          <ActionMenu
            label="更多操作"
            items={[
              {
                label: "完整规则校验",
                icon: <ShieldCheckIcon size={15} />,
                action: () => void runValidate(),
                disabled: busy,
              },
              {
                label: "从账号作品匹配链接",
                icon: <LinkSimpleIcon size={15} />,
                action: () => void runMatchAccountLinks(),
                disabled: busy,
              },
              ...(hasPublishedOrData
                ? [
                    {
                      label: "生成复盘文案",
                      icon: <FileTextIcon size={15} />,
                      action: () => void loadReviewText(reviewDays),
                    },
                  ]
                : []),
              {
                label: "归档笔记",
                icon: <NotebookIcon size={15} />,
                action: () => setNotesOpen(true),
              },
              {
                label: `执行日志（${episode.logs.length}）`,
                icon: <TerminalWindowIcon size={15} />,
                action: () => setLogsOpen(true),
              },
              {
                label: "删除此作品",
                icon: <TrashIcon size={15} />,
                action: () => void removeEpisode(),
                danger: true,
              },
            ]}
          />
        </div>
      </header>

      {/* ── 主工作区：左上传与文案台 / 右检查与发布设置 ─────────────────────── */}
      <div className="pub-studio-grid">
        <div className="pub-studio-main">
          {/* 1. 视频成片预览与零拷贝/拖拽上传台 */}
          <section className="ops-panel pub-card" ref={mediaRef}>
            <div className="pub-card-head">
              <div>
                <h2>
                  <FilmStripIcon size={17} weight="duotone" />
                  视频成片
                </h2>
              </div>
              {uploadProgress ? (
                <div className="pub-upload-badge-wrap" role="status">
                  <span className="pub-upload-badge">{uploadProgress}</span>
                  {pickingMedia ? (
                    <>
                      <button
                        type="button"
                        className="pub-dropzone-alt"
                        style={{ fontSize: 12 }}
                        onClick={() => void cancelPendingPicker(true)}
                      >
                        改用浏览器选文件
                      </button>
                      <button
                        type="button"
                        className="pub-dropzone-alt"
                        style={{ fontSize: 12, color: "var(--t3)" }}
                        onClick={() => void cancelPendingPicker(false)}
                      >
                        取消
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* 隐藏的浏览器上传兜底（用于远程访问或跨设备拷贝） */}
            <input
              ref={fallbackUploadRef}
              type="file"
              hidden
              disabled={demo || busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                const { kind, slot, platform } = fallbackUploadTargetRef.current;
                if (file) void handleUploadMedia(file, kind, slot, platform);
                e.target.value = "";
              }}
            />

            {/* 主视频预览 / 拖拽替换 / 零拷贝选择区 */}
            {mainVideo ? (
              <div
                className={`pub-video-stage${dragTarget === "video" ? " is-drag" : ""}`}
                onDragEnter={(e) => {
                  e.preventDefault();
                  if (!demo) setDragTarget("video");
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  if (!demo && dragTarget !== "video") setDragTarget("video");
                }}
                onDragLeave={(e) => handleDragLeaveSafe(e, "video")}
                onDrop={(e) => handleDrop(e, "video")}
              >
                {dragTarget === "video" ? (
                  <div className="pub-drag-overlay">
                    <UploadSimpleIcon size={26} />
                    <span>松开即可上传替换视频</span>
                  </div>
                ) : null}
                <video
                  key={`${mainVideo.rel}:${mainVideo.updatedAt}:${mainVideo.sourcePath ?? ""}:${videoReloadKey}`}
                  controls
                  playsInline
                  preload="metadata"
                  poster={
                    anyPosterCover
                      ? api.publishEpisodeMediaFileUrl(
                          id,
                          anyPosterCover.rel,
                          anyPosterCover.updatedAt,
                        )
                      : undefined
                  }
                  src={api.publishEpisodeMediaFileUrl(
                    id,
                    mainVideo.rel,
                    mainVideo.updatedAt,
                  )}
                  onLoadedMetadata={() => setVideoError("")}
                  onCanPlay={() => setVideoError("")}
                  onError={() =>
                    setVideoError(
                      "视频预览加载失败：若刚更新过代码请先重启 :8790 服务；若为 HEVC/ProRes 编码，浏览器可能不支持直接解码（不影响自动填表上传）。",
                    )
                  }
                />
                {videoError ? (
                  <div className="pub-video-err" role="alert">
                    <span>
                      <WarningCircleIcon size={15} weight="fill" />
                      {videoError}
                    </span>
                    <Button
                      size="sm"
                      onClick={() => {
                        setVideoError("");
                        setVideoReloadKey((n) => n + 1);
                      }}
                    >
                      重试加载
                    </Button>
                  </div>
                ) : null}
                <div className="pub-video-bar">
                  <div className="pub-video-meta">
                    <strong title={mainVideo.sourcePath || mainVideo.name}>
                      {mainVideo.name}
                    </strong>
                    <span>
                      {fmtBytes(mainVideo.bytes)}
                      {episode.durationSec
                        ? ` · ${Math.floor(episode.durationSec / 60)}分${Math.round(episode.durationSec % 60)}秒`
                        : ""}
                      {mainVideo.mode && mainVideo.mode !== "copy" ? (
                        <span
                          className="pub-mode-pill"
                          title={mainVideo.sourcePath || "零拷贝直接关联，不占额外硬盘"}
                        >
                          <LinkSimpleIcon size={11} /> 零拷贝关联
                        </span>
                      ) : null}
                    </span>
                  </div>
                  {!demo ? (
                    <div className="row" style={{ gap: 6 }}>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void handlePickLocalMedia("video", "main")}
                      >
                        <FolderOpenIcon size={13} /> 更换视频
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        title={
                          mainVideo.mode && mainVideo.mode !== "copy"
                            ? "取消关联（不删除原文件）"
                            : "移除视频"
                        }
                        onClick={() => void handleDeleteMedia(mainVideo)}
                      >
                        <TrashIcon size={13} />
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div
                role={demo ? undefined : "button"}
                tabIndex={demo ? -1 : 0}
                className={`pub-dropzone${dragTarget === "video" ? " is-drag" : ""}${demo ? " is-demo" : ""}`}
                onClick={() => {
                  if (!demo && !busy) void handlePickLocalMedia("video", "main");
                }}
                onKeyDown={(e) => {
                  if (!demo && !busy && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    void handlePickLocalMedia("video", "main");
                  }
                }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  if (!demo) setDragTarget("video");
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  if (!demo && dragTarget !== "video") setDragTarget("video");
                }}
                onDragLeave={(e) => handleDragLeaveSafe(e, "video")}
                onDrop={(e) => handleDrop(e, "video")}
              >
                <span className="pub-dropzone-icon">
                  <FolderOpenIcon size={24} weight="duotone" />
                </span>
                <strong>
                  {demo
                    ? "演示模式暂不预览本地视频"
                    : dragTarget === "video"
                      ? "松开即可上传视频"
                      : "点击选择本地视频（零拷贝秒连），或拖入视频文件"}
                  {!demo ? <RequiredMark /> : null}
                </strong>
                <small>
                  支持 MP4 / MOV / MKV / WebM · 点击选片直接关联原文件不拷贝；拖拽走上传导入
                  {!demo ? (
                    <>
                      {" · "}
                      <button
                        type="button"
                        className="pub-dropzone-alt"
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerBrowserUpload("video", "main");
                        }}
                      >
                        远程浏览器上传
                      </button>
                    </>
                  ) : null}
                </small>
              </div>
            )}

            {/* 辅助文件行：字幕 +（仅启用 IG 时显示）IG 专用视频 */}
            {!demo ? (
              <div className="pub-aux-row">
                {subtitleFile ? (
                  <span className="pub-aux-chip is-done" title={subtitleFile.sourcePath}>
                    <CheckCircleIcon size={13} weight="fill" />
                    字幕：{subtitleFile.name}（{fmtBytes(subtitleFile.bytes)}）
                    <button
                      type="button"
                      onClick={() => void handleDeleteMedia(subtitleFile)}
                      title="取消关联字幕（不删原文件）"
                    >
                      ×
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="pub-aux-chip"
                    disabled={busy}
                    onClick={() => void handlePickLocalMedia("subtitle", "main")}
                  >
                    <FolderOpenIcon size={13} />
                    关联字幕（.srt / .vtt，可选）
                  </button>
                )}

                {enabledPlatforms.includes("instagram") ? (
                  igVideo ? (
                    <span className="pub-aux-chip is-done" title={igVideo.sourcePath}>
                      <CheckCircleIcon size={13} weight="fill" />
                      IG 专用版：{fmtBytes(igVideo.bytes)}
                      <button
                        type="button"
                        onClick={() => void handleDeleteMedia(igVideo)}
                        title="取消关联 IG 专用版"
                      >
                        ×
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="pub-aux-chip"
                      disabled={busy}
                      onClick={() => void handlePickLocalMedia("video_ig", "instagram")}
                    >
                      <FolderOpenIcon size={13} />
                      关联 Instagram 专用压缩版（≤1GB，可选）
                    </button>
                  )
                ) : null}
              </div>
            ) : null}
          </section>

          {/* 2. 多平台标题、文案与封面编辑台（Tab 切换，支持通用与分平台独立封面） */}
          <section className="ops-panel pub-card" ref={copyRef}>
            <div className="pub-card-head">
              <h2>
                <PencilSimpleIcon size={17} weight="duotone" />
                标题、文案与封面
              </h2>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <Button
                  size="sm"
                  className="pub-ai-btn"
                  disabled={busy}
                  onClick={() => openAiWriter(activeTab)}
                >
                  <SparkleIcon size={14} weight="fill" />
                  AI 帮写
                </Button>
                {activeTab === "common" ? (
                  <Button
                    size="sm"
                    disabled={enabledPlatforms.length === 0}
                    onClick={syncCommonToAll}
                  >
                    一键同步到各平台
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant={dirty ? "primary" : "default"}
                  disabled={!dirty || saving || busy}
                  onClick={() => void saveAllCopy(false)}
                >
                  <FloppyDiskIcon size={13} />
                  {saving ? "保存中…" : dirty ? "保存文案" : "已保存"}
                </Button>
              </div>
            </div>

            <div className="pub-copy-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "common"}
                className={`pub-copy-tab${activeTab === "common" ? " is-active" : ""}`}
                onClick={() => setActiveTab("common")}
              >
                <span>通用设置</span>
              </button>
              {enabledPlatforms.map((p) => {
                const check = checkPlatformCopy(p, drafts[p]!);
                const hasCustomCover = (PLATFORM_COVER_SLOTS[p] ?? []).some((r) =>
                  platformCoverByKey.has(`${p}:${r}`),
                );
                return (
                  <button
                    key={p}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === p}
                    className={`pub-copy-tab${activeTab === p ? " is-active" : ""}`}
                    onClick={() => setActiveTab(p)}
                    title={hasCustomCover ? `${legacyPlatformName(p)}（已设独立封面）` : undefined}
                  >
                    <LegacyLogo platform={p} size={15} />
                    <span>{legacyPlatformName(p)}</span>
                    <i className={`pub-tab-dot is-${check.level}`} />
                  </button>
                );
              })}
            </div>

            {activeTab === "common" ? (
              <div
                className={`pub-copy-split${
                  activeCommonCoverSlots.length === 0
                    ? " is-no-cover"
                    : activeCommonCoverSlots.some((s) => s.id === "16x9")
                      ? " has-wide-cover"
                      : ""
                }`}
              >
                {/* 左侧：仅展示当前已选平台所需的封面比例（不展示备用封面） */}
                {activeCommonCoverSlots.length ? (
                  <div className="pub-covers-col">
                    <div className="pub-covers-col-head">
                      <span>
                        <ImageIcon size={15} weight="duotone" />
                        通用封面（{activeCommonCoverSlots.length} 种比例）
                      </span>
                      <small>自动校验图片比例（±5%）；切到单平台 Tab 可单独替换</small>
                    </div>
                    <div className="pub-cover-stack">
                      {activeCommonCoverSlots.map((slot) => {
                        const usedBy = platformsByRatio.get(slot.id) ?? [];
                        const usageHint = usedBy.length
                          ? `用于：${usedBy.join(" · ")}`
                          : "已上传";
                        return renderCoverCard(slot, { usageHint });
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="pub-cover-empty-note">
                    当前所选平台默认取视频首帧，无需单独上传封面。
                  </div>
                )}

                {/* 右侧：标题、正文与话题标签 */}
                <div className="pub-copy-fields">
                  <label className="ops-field">
                    <div className="pub-label-row">
                      <span className="ops-field-label">
                        作品标题
                        <RequiredMark />
                      </span>
                      <button
                        type="button"
                        className="pub-ai-inline-btn"
                        onClick={() => openAiWriter("common")}
                      >
                        <SparkleIcon size={12} weight="fill" />
                        AI 生成 6 个标题
                      </button>
                    </div>
                    <input
                      className="ops-form-input"
                      value={workTitle}
                      placeholder="填写主标题，或点右上角让 AI 生成 6 个候选标题"
                      onChange={(e) => {
                        setWorkTitle(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </label>
                  <label className="ops-field">
                    <span className="ops-field-label">通用正文 / 简介</span>
                    <textarea
                      rows={activeCommonCoverSlots.length > 1 ? 13 : 9}
                      className="ops-form-textarea"
                      value={commonBody}
                      placeholder="在这里写一版通用文案，或用「AI 帮写」一键生成；点「一键同步到各平台」会按各平台字数上限裁切填入。"
                      onChange={(e) => {
                        setCommonBody(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </label>
                  <label className="ops-field">
                    <span className="ops-field-label">通用话题标签（逗号、空格或 # 分隔）</span>
                    <input
                      className="ops-form-input"
                      value={commonTags}
                      placeholder="AI工作流, 效率工具, 自媒体"
                      onChange={(e) => {
                        setCommonTags(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </label>
                </div>
              </div>
            ) : activePlatformRule && activePlatformDraft ? (() => {
              const needed = PLATFORM_COVER_SLOTS[activeTab] ?? [];
              const slotDefs = needed
                .map((r) => COVER_SLOTS.find((s) => s.id === r))
                .filter((s): s is (typeof COVER_SLOTS)[number] => Boolean(s));
              return (
              <div
                className={`pub-copy-split${
                  slotDefs.length === 0
                    ? " is-no-cover"
                    : slotDefs.some((s) => s.id === "16x9")
                      ? " has-wide-cover"
                      : ""
                }`}
              >
                {/* 左侧：单平台封面（默认继承通用，可点击/拖入单独覆盖） */}
                {slotDefs.length ? (
                  <div className="pub-covers-col">
                    <div className="pub-covers-col-head">
                      <span>
                        <ImageIcon size={15} weight="duotone" />
                        {legacyPlatformName(activeTab)}封面
                      </span>
                      <small>默认继承通用封面，上传时自动校验比例（±5%）</small>
                    </div>
                    <div className="pub-cover-stack">
                      {slotDefs.map((slot) => {
                        const hasOv = platformCoverByKey.has(`${activeTab}:${slot.id}`);
                        const hasCommon = commonCoverBySlot.has(slot.id);
                        const usageHint = hasOv
                          ? "已覆盖通用封面"
                          : hasCommon
                            ? "继承通用 · 点击或拖入可单独替换"
                            : "点击选择或拖入图片";
                        return renderCoverCard(slot, {
                          platform: activeTab,
                          usageHint,
                        });
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="pub-cover-empty-note">
                    {legacyPlatformName(activeTab)} 发帖默认使用视频首帧，无需单独设置封面。
                  </div>
                )}

                {/* 右侧：平台校验提醒、标题、正文与标签 */}
                <div className="pub-copy-fields">

                {(() => {
                  const res = checkPlatformCopy(activeTab, activePlatformDraft);
                  if (!res.messages.length) return null;
                  return (
                    <div className={`pub-copy-alert is-${res.level}`}>
                      {res.level === "error" ? (
                        <WarningCircleIcon size={15} weight="fill" />
                      ) : (
                        <WarningIcon size={15} weight="fill" />
                      )}
                      <span>{res.messages.join("；")}</span>
                    </div>
                  );
                })()}

                {activePlatformRule.hasTitle && activePlatformRule.titleMax ? (
                  <label className="ops-field">
                    <div className="pub-label-row">
                      <span className="ops-field-label">
                        {activePlatformRule.titleLabel}
                        <RequiredMark />
                      </span>
                      <div className="row" style={{ gap: 8 }}>
                        <button
                          type="button"
                          className="pub-ai-inline-btn"
                          onClick={() => openAiWriter(activeTab)}
                        >
                          <SparkleIcon size={12} weight="fill" />
                          AI 写 6 个
                        </button>
                        <span
                          className={`pub-char-count${
                            charLen(activePlatformDraft.title) > activePlatformRule.titleMax ||
                            charLen(activePlatformDraft.title) === 0
                              ? " is-err"
                              : ""
                          }`}
                        >
                          {charLen(activePlatformDraft.title)} / {activePlatformRule.titleMax}
                        </span>
                      </div>
                    </div>
                    <input
                      className="ops-form-input"
                      value={activePlatformDraft.title}
                      placeholder={`输入${legacyPlatformName(activeTab)}${activePlatformRule.titleLabel}`}
                      onChange={(e) => updateDraft(activeTab, { title: e.target.value })}
                    />
                  </label>
                ) : null}

                <label className="ops-field">
                  <div className="pub-label-row">
                    <span className="ops-field-label">
                      {activePlatformRule.bodyLabel}
                      {activePlatformRule.bodyRequired ? <RequiredMark /> : null}
                    </span>
                    <div className="row" style={{ gap: 8 }}>
                      {!activePlatformRule.hasTitle ? (
                        <button
                          type="button"
                          className="pub-ai-inline-btn"
                          onClick={() => openAiWriter(activeTab)}
                        >
                          <SparkleIcon size={12} weight="fill" />
                          AI 帮写
                        </button>
                      ) : null}
                      <span
                        className={`pub-char-count${
                          charLen(activePlatformDraft.body) > activePlatformRule.bodyMax ||
                          (activePlatformRule.bodyRequired &&
                            charLen(activePlatformDraft.body) === 0)
                            ? " is-err"
                            : ""
                        }`}
                      >
                        {charLen(activePlatformDraft.body)} / {activePlatformRule.bodyMax}
                      </span>
                    </div>
                  </div>
                  <textarea
                    rows={slotDefs.length > 1 ? 12 : 9}
                    className="ops-form-textarea"
                    value={activePlatformDraft.body}
                    placeholder={`输入${legacyPlatformName(activeTab)}${activePlatformRule.bodyLabel}`}
                    onChange={(e) => updateDraft(activeTab, { body: e.target.value })}
                  />
                </label>

                <label className="ops-field">
                  <span className="ops-field-label">话题标签（逗号、空格或 # 分隔）</span>
                  <input
                    className="ops-form-input"
                    value={activePlatformDraft.tagsText}
                    placeholder="标签1, 标签2, 标签3"
                    onChange={(e) => updateDraft(activeTab, { tagsText: e.target.value })}
                  />
                </label>

                {activePlatformTask?.shot ? (
                  <div className="pub-shot-box">
                    <span className="ops-field-label">上次填写截图</span>
                    <img
                      loading="lazy"
                      src={`/api/publish/episodes/${encodeURIComponent(episode.id)}/shot?p=${encodeURIComponent(activeTab)}`}
                      alt="填写页面截图"
                      onClick={() =>
                        setPreviewImg({
                          src: `/api/publish/episodes/${encodeURIComponent(episode.id)}/shot?p=${encodeURIComponent(activeTab)}`,
                          title: `${legacyPlatformName(activeTab)} 填写截图`,
                        })
                      }
                    />
                  </div>
                ) : null}
                </div>
              </div>
              );
            })() : null}
          </section>
        </div>

        {/* ── 右侧栏：待发布提醒 / 检查清单 / 发布设置 / 状态 ─────────────── */}
        <aside className="pub-studio-side">
          {todoTasks.length ? (
            <section className="ops-panel pub-card pub-todo-card">
              <div className="pub-card-head">
                <h2>等你确认发布（{todoTasks.length}）</h2>
              </div>
              <p className="ops-field-hint" style={{ margin: 0 }}>
                已在专用 Chrome 填好表单，核对无误后手动点击平台发布按钮。
              </p>
              <div className="pub-side-list">
                {todoTasks.map((task) => (
                  <div className="pub-side-row" key={task.platform}>
                    <LegacyLogo platform={task.platform} size={20} />
                    <div className="pub-side-row-text">
                      <strong>{legacyPlatformName(task.platform) || task.name}</strong>
                      <small>{task.detail || "等待人工确认"}</small>
                    </div>
                    {OVERSEAS_SUBMIT_PLATFORMS.has(task.platform) && !demo ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void submitOverseas(task)}
                      >
                        补交
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        setTaskModal({
                          platform: task.platform,
                          name: legacyPlatformName(task.platform) || task.name,
                          state: "published",
                          url: task.url || "",
                          detail: "人工确认已发布",
                        })
                      }
                    >
                      已发布
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* 已发布后才展示数据摘要卡（点击弹出完整表格与 72h 走势！） */}
          {hasPublishedOrData ? (
            <section className="ops-panel pub-card">
              <div className="pub-card-head">
                <h2>
                  <ChartLineUpIcon size={16} weight="duotone" />
                  数据表现
                </h2>
                <button
                  type="button"
                  className="ui-text-button"
                  style={{ fontSize: 12 }}
                  onClick={() => setAnalyticsOpen(true)}
                >
                  详细数据 ›
                </button>
              </div>
              <div className="pub-kpi-mini">
                <div>
                  <small>全平台播放</small>
                  <b>{episode.views > 0 ? fmt(episode.views) : "–"}</b>
                </div>
                <div>
                  <small>累计互动</small>
                  <b>{episode.views > 0 ? fmt(episode.inter) : "–"}</b>
                </div>
                <div>
                  <small>互动率</small>
                  <b>{episode.views > 0 ? pct(episode.inter, episode.views, 1) : "–"}</b>
                </div>
                <div>
                  <small>已发布平台</small>
                  <b>
                    {publishedTasks.length}/{activeTasks.length}
                  </b>
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <Button
                  size="sm"
                  style={{ flex: 1 }}
                  onClick={() => setAnalyticsOpen(true)}
                >
                  查看明细与走势
                </Button>
                <Button
                  size="sm"
                  style={{ flex: 1 }}
                  onClick={() => void loadReviewText(reviewDays)}
                >
                  复盘文案
                </Button>
              </div>
            </section>
          ) : null}

          {/* 发布前检查清单 */}
          <section className="ops-panel pub-card">
            <div className="pub-card-head">
              <h2>
                <ShieldCheckIcon size={16} weight="duotone" />
                发布前检查
              </h2>
              <StatusChip
                state={isReadyToPublish ? "ok" : "failed"}
                label={isReadyToPublish ? "可发布" : `缺 ${blockingItems.length} 项`}
              />
            </div>
            <ul className="pub-checklist">
              {liveChecklist.map((item) => (
                <li key={item.id} className={`is-${item.level}`}>
                  <span className="pub-check-icon">
                    {item.level === "ok" ? (
                      <CheckCircleIcon size={15} weight="fill" />
                    ) : item.level === "warn" ? (
                      <WarningIcon size={15} weight="fill" />
                    ) : (
                      <WarningCircleIcon size={15} weight="fill" />
                    )}
                  </span>
                  <div className="pub-check-body">
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </div>
                  {item.id === "plugin" &&
                  item.level === "error" &&
                  readiness?.builtinPluginAvailable &&
                  !demo ? (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() => void enableBuiltinPlugin()}
                    >
                      一键启用
                    </Button>
                  ) : item.level !== "ok" ? (
                    <button
                      type="button"
                      className="ui-text-button"
                      style={{ fontSize: 11.5, flex: "none" }}
                      onClick={() => jumpToIssue(item)}
                    >
                      去处理
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>

          {/* 发布设置 */}
          <section className="ops-panel pub-card" ref={platformsRef}>
            <div className="pub-card-head">
              <h2>发布设置</h2>
            </div>
            <label className="ops-field">
              <span className="ops-field-label">定时发布（留空为立即/不定时）</span>
              <input
                type="datetime-local"
                className="ops-form-input"
                value={scheduleVal}
                onChange={(e) => {
                  setScheduleVal(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <div className="ops-field">
              <span className="ops-field-label">
                发布平台（已选 {enabledPlatforms.length} 个）
                <RequiredMark />
              </span>
              <div className="ops-chip-group">
                {PUBLISH_PLATFORMS.map((p) => (
                  <PlatformChip
                    key={p}
                    platform={p}
                    selected={Boolean(drafts[p]?.enabled)}
                    onToggle={() => togglePlatform(p)}
                  />
                ))}
              </div>
            </div>
          </section>

          {/* 精简平台状态列表（不展示未发布空数据列） */}
          <section className="ops-panel pub-card">
            <div className="pub-card-head">
              <h2>平台状态（{activeTasks.length}）</h2>
            </div>
            {activeTasks.length ? (
              <div className="pub-side-list">
                {activeTasks.map((task) => {
                  const hasUrl = /^https?:\/\//i.test(task.url);
                  return (
                    <div className="pub-side-row" key={task.platform}>
                      <LegacyLogo platform={task.platform} size={19} />
                      <div className="pub-side-row-text">
                        <strong>{legacyPlatformName(task.platform) || task.name}</strong>
                        <small>
                          {hasUrl ? (
                            <a
                              className="ops-link"
                              href={task.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              查看作品 ↗
                            </a>
                          ) : task.publishedAt ? (
                            task.publishedAt.slice(5, 16)
                          ) : (
                            task.stateCn
                          )}
                        </small>
                      </div>
                      <StatusChip state={task.state} label={task.stateCn} />
                      <button
                        type="button"
                        className="ui-text-button"
                        style={{ fontSize: 11.5 }}
                        onClick={() =>
                          setTaskModal({
                            platform: task.platform,
                            name: legacyPlatformName(task.platform) || task.name,
                            state: task.state,
                            url: task.url || "",
                            detail: task.detail || "",
                          })
                        }
                      >
                        修改
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="ops-field-hint" style={{ margin: 0 }}>
                请在上方勾选要发布的平台并保存。
              </p>
            )}
          </section>
        </aside>
      </div>

      {/* ── 弹窗区（全部无二级副文本） ──────────────────────────────────────── */}

      {readinessOpen ? (
        <Panel title="发布前检查未完成" onClose={() => setReadinessOpen(false)}>
          <div style={{ display: "grid", gap: 12 }}>
            <p style={{ margin: 0, fontSize: 13, color: "var(--t2)" }}>
              请先补齐以下必要信息后再开始自动填表：
            </p>
            <ul className="pub-checklist">
              {liveChecklist
                .filter((i) => i.level !== "ok")
                .map((item) => (
                  <li key={item.id} className={`is-${item.level}`}>
                    <span className="pub-check-icon">
                      {item.level === "error" ? (
                        <WarningCircleIcon size={16} weight="fill" />
                      ) : (
                        <WarningIcon size={16} weight="fill" />
                      )}
                    </span>
                    <div className="pub-check-body">
                      <strong>{item.label}</strong>
                      <small>{item.detail}</small>
                    </div>
                    {item.id === "plugin" &&
                    readiness?.builtinPluginAvailable &&
                    !demo ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void enableBuiltinPlugin()}
                      >
                        <PuzzlePieceIcon size={13} /> 一键启用
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => jumpToIssue(item)}>
                        去处理
                      </Button>
                    )}
                  </li>
                ))}
            </ul>
            <div className="ui-form-footer">
              <Button variant="primary" onClick={() => setReadinessOpen(false)}>
                知道了
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {runOpen ? (
        <Panel title="开始自动填表发布" onClose={() => !busy && setRunOpen(false)}>
          <div style={{ display: "grid", gap: 14 }}>
            <div className="ops-field">
              <span className="ops-field-label">
                本轮要执行的平台（已选 {runOnly.length}/{enabledPlatforms.length}）
              </span>
              <div className="ops-chip-group">
                {enabledPlatforms.map((p) => (
                  <PlatformChip
                    key={p}
                    platform={p}
                    selected={runOnly.includes(p)}
                    onToggle={() =>
                      setRunOnly((prev) =>
                        prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
                      )
                    }
                  />
                ))}
              </div>
            </div>
            <AppleSwitch
              checked={runForce}
              onChange={setRunForce}
              label="重新填写已填过 / 异常的平台"
            />
            {scheduleVal ? (
              <AppleSwitch
                checked={runNow}
                onChange={setRunNow}
                label="忽略定时设置，立即开始填写"
              />
            ) : null}
            <p className="ops-field-hint" style={{ margin: 0 }}>
              国内平台（B站 / 抖音 / 小红书 / 视频号 / 快手 / 知乎 / 公众号）只会填写表单并停在人工确认界面，不会自动点最终发布。
            </p>
            <div className="ui-form-footer">
              <Button disabled={busy} onClick={() => setRunOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy || runOnly.length === 0}
                onClick={() => void submitRunFill()}
              >
                <PlayIcon size={14} weight="fill" />
                {busy ? "启动中…" : `开始填写（${runOnly.length} 平台）`}
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {analyticsOpen ? (
        <Panel wide title="各平台数据与 72 小时走势" onClose={() => setAnalyticsOpen(false)}>
          <div style={{ display: "grid", gap: 18 }}>
            <div className="ops-grid-4" style={{ gap: 10 }}>
              {[
                ["全平台播放", episode.views > 0 ? fmt(episode.views) : "–"],
                ["累计互动", episode.views > 0 ? fmt(episode.inter) : "–"],
                ["互动率", episode.views > 0 ? pct(episode.inter, episode.views, 1) : "–"],
                ["已发布平台", `${publishedTasks.length}/${activeTasks.length}`],
              ].map(([label, val]) => (
                <div className="pub-stat-tile" key={label}>
                  <small>{label}</small>
                  <b>{val}</b>
                </div>
              ))}
            </div>

            <Table variant="embedded" compact>
              <TableHeader>
                <TableRow>
                  <TableHead>平台</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>发布时间</TableHead>
                  <TableHead align="right">播放</TableHead>
                  <TableHead align="right">赞</TableHead>
                  <TableHead align="right">评论</TableHead>
                  <TableHead align="right">收藏</TableHead>
                  <TableHead align="right">转发</TableHead>
                  <TableHead align="right">互动率</TableHead>
                  <TableHead align="right">链接</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orderedTasks
                  .filter((t) => t.state !== "skipped")
                  .map((task) => {
                    const metric = task.m;
                    const url = /^https?:\/\//i.test(task.url) ? task.url : "";
                    return (
                      <TableRow key={task.platform}>
                        <TableCell>
                          <span className="row" style={{ gap: 7 }}>
                            <LegacyLogo platform={task.platform} size={18} />
                            <span>{legacyPlatformName(task.platform) || task.name}</span>
                          </span>
                        </TableCell>
                        <TableCell>
                          <StatusChip state={task.state} label={task.stateCn} />
                        </TableCell>
                        <TableCell className="muted">
                          {task.publishedAt ? task.publishedAt.slice(5, 16) : "–"}
                        </TableCell>
                        <TableCell align="right">
                          <b>{fmtN(metric?.views)}</b>
                        </TableCell>
                        <TableCell align="right">{fmtN(metric?.likes)}</TableCell>
                        <TableCell align="right">{fmtN(metric?.comments)}</TableCell>
                        <TableCell align="right">{fmtN(metric?.favorites)}</TableCell>
                        <TableCell align="right">{fmtN(metric?.shares)}</TableCell>
                        <TableCell align="right">
                          {metric?.views ? pct(inter(metric), metric.views, 1) : "–"}
                        </TableCell>
                        <TableCell align="right">
                          {url ? (
                            <a
                              className="ops-link"
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              打开 ↗
                            </a>
                          ) : (
                            <span className="faint">–</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>

            {episode.reviews.length ? (
              <div>
                <h4 style={{ margin: "0 0 8px", fontSize: 13.5 }}>阶段复盘对比</h4>
                <ReviewRows reviews={episode.reviews} />
              </div>
            ) : null}

            {series.length ? (
              <div>
                <h4 style={{ margin: "0 0 8px", fontSize: 13.5 }}>72 小时播放走势</h4>
                <LegacyLineChart series={series} />
              </div>
            ) : null}

            <div className="ui-form-footer">
              {!demo && canCollectMetrics ? (
                <Button disabled={busy} onClick={() => void runMetrics()}>
                  <ArrowsClockwiseIcon size={14} /> 刷新采集
                </Button>
              ) : null}
              <Button variant="primary" onClick={() => setAnalyticsOpen(false)}>
                关闭
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {reviewOpen ? (
        <Panel wide title="复盘文案" onClose={() => setReviewOpen(false)}>
          <div style={{ display: "grid", gap: 12 }}>
            <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
              <FilterTabs
                value={String(reviewDays)}
                onChange={(next) => void loadReviewText(Number(next) as 1 | 3 | 7)}
                items={[
                  { id: "1", label: "第 1 天" },
                  { id: "3", label: "第 3 天" },
                  { id: "7", label: "第 7 天" },
                ]}
              />
              <div className="row wrap" style={{ gap: 8 }}>
                <Button
                  size="sm"
                  disabled={reviewLoading || !reviewText}
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(reviewText)
                      .then(() => setNotice("复盘文案已复制"))
                  }
                >
                  <CopyIcon size={14} /> 复制文案
                </Button>
                {!demo ? (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy || reviewLoading || !reviewText}
                    onClick={() => void pushReviewToFeishu()}
                  >
                    <PaperPlaneTiltIcon size={14} /> 推送飞书
                  </Button>
                ) : null}
              </div>
            </div>
            <pre className="ops-code-box">
              {reviewLoading ? "正在生成复盘文案…" : reviewText}
            </pre>
          </div>
        </Panel>
      ) : null}

      {logsOpen ? (
        <Panel wide title="执行日志" onClose={() => setLogsOpen(false)}>
          <div style={{ display: "grid", gap: 12 }}>
            <pre className="ops-code-box" style={{ maxHeight: 360 }}>
              {episode.logs.length
                ? episode.logs
                    .map((log) => {
                      const result = formatLogResult(log.result);
                      const platformLabel = log.platform
                        ? legacyPlatformName(log.platform)
                        : "-";
                      return `${when(log.ts)}  ${platformLabel}  ${log.action}  ${result}`;
                    })
                    .join("\n")
                : "还没有执行日志"}
            </pre>
            {episode.dir ? (
              <details className="sys-fold">
                <summary>本地素材存储位置（系统自动管理）</summary>
                <div className="sys-fold-body">
                  <code style={{ fontSize: 12, wordBreak: "break-all" }}>
                    {episode.dir}
                  </code>
                </div>
              </details>
            ) : null}
            <div className="ui-form-footer">
              <Button variant="primary" onClick={() => setLogsOpen(false)}>
                关闭
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {notesOpen ? (
        <Panel wide title="归档笔记" onClose={() => setNotesOpen(false)}>
          <ArchiveNotesPanel episodeId={episode.id} />
        </Panel>
      ) : null}

      {taskModal ? (
        <Panel
          title={`修改状态 · ${taskModal.name}`}
          onClose={() => !busy && setTaskModal(null)}
        >
          <form
            style={{ display: "grid", gap: 14 }}
            onSubmit={(event) => void saveTaskModal(event)}
          >
            <label className="ops-field">
              <span className="ops-field-label">状态</span>
              <select
                className="ops-form-select"
                value={taskModal.state}
                onChange={(e) => setTaskModal({ ...taskModal, state: e.target.value })}
              >
                {TASK_STATE_CHOICES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="ops-field">
              <span className="ops-field-label">作品链接（可选，填写后可采集数据）</span>
              <input
                type="url"
                className="ops-form-input"
                placeholder="https://..."
                value={taskModal.url}
                onChange={(e) => setTaskModal({ ...taskModal, url: e.target.value })}
              />
            </label>
            <label className="ops-field">
              <span className="ops-field-label">备注说明</span>
              <input
                className="ops-form-input"
                placeholder="例如：已手动确认发布"
                value={taskModal.detail}
                onChange={(e) => setTaskModal({ ...taskModal, detail: e.target.value })}
              />
            </label>
            <div className="ui-form-footer">
              <Button type="button" disabled={busy} onClick={() => setTaskModal(null)}>
                取消
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                保存
              </Button>
            </div>
          </form>
        </Panel>
      ) : null}

      {validation ? (
        <Panel title="完整规则校验结果" onClose={() => setValidation(null)}>
          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <StatusChip
                state={validation.ok ? "ok" : "failed"}
                label={validation.ok ? "校验通过" : "校验未通过"}
              />
            </div>
            <pre className="ops-code-box">{validation.text}</pre>
            <div className="ui-form-footer">
              <Button variant="primary" onClick={() => setValidation(null)}>
                关闭
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {aiOpen ? (
        <Panel
          wide
          title={`AI 帮写 · ${aiScope === "common" ? "多平台通用" : legacyPlatformName(aiScope)}`}
          onClose={() => !aiLoading && setAiOpen(false)}
        >
          <div className="pub-ai-modal">
            <div className="pub-ai-controls">
              <div className="pub-ai-row">
                <label className="row" style={{ gap: 8, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 600, color: "var(--t1)" }}>生成范围</span>
                  <select
                    className="ops-form-select"
                    style={{ width: "auto", minWidth: 132, padding: "4px 28px 4px 10px" }}
                    value={aiScope}
                    disabled={aiLoading}
                    onChange={(e) => {
                      setAiScope(e.target.value);
                      setAiResult(null);
                      setAiHistoryTitles([]);
                    }}
                  >
                    <option value="common">多平台通用（≤30字）</option>
                    {enabledPlatforms.map((p) => {
                      const r = PLATFORM_RULES[p];
                      const lim = r?.hasTitle && r.titleMax ? `≤${r.titleMax}字` : "配文钩子";
                      return (
                        <option key={p} value={p}>
                          {legacyPlatformName(p)}（{lim}）
                        </option>
                      );
                    })}
                  </select>
                </label>
                {anyPosterCover ? (
                  <span className="pub-ai-meta">
                    <ImageIcon size={13} /> 已自动参考封面图
                  </span>
                ) : null}
              </div>

              <label className="ops-field">
                <span className="ops-field-label">主题要点 / 补充要求（可选）</span>
                <textarea
                  rows={2}
                  className="ops-form-textarea"
                  value={aiTopic}
                  disabled={aiLoading}
                  placeholder="例如：这期讲怎么用 AI 3 步做短视频脚本，受众是新手自媒体，想突出省时间和真实避坑…"
                  onChange={(e) => setAiTopic(e.target.value)}
                />
              </label>

              <div className="pub-ai-row">
                <div className="pub-ai-styles">
                  {AI_COPY_STYLES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      disabled={aiLoading}
                      className={`pub-ai-style-chip${aiStyle === st.id ? " is-active" : ""}`}
                      onClick={() => setAiStyle(st.id)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={aiLoading}
                  onClick={() => void runAiGenerate(Boolean(aiResult))}
                >
                  <SparkleIcon size={14} weight="fill" />
                  {aiLoading
                    ? "正在生成 6 个标题…"
                    : aiResult
                      ? "换一批 6 个"
                      : "生成 6 个标题与文案"}
                </Button>
              </div>
            </div>

            {aiError ? (
              <div className="pub-copy-alert is-error" style={{ justifyContent: "space-between" }}>
                <span className="row" style={{ gap: 6 }}>
                  <WarningCircleIcon size={15} weight="fill" />
                  {aiError}
                </span>
                {aiError.includes("系统与集成") ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setAiOpen(false);
                      navigate("/system?tab=integrations");
                    }}
                  >
                    前往配置 AI
                  </Button>
                ) : null}
              </div>
            ) : null}

            {aiResult ? (
              <>
                <div style={{ display: "grid", gap: 8 }}>
                  <div className="pub-ai-section-head">
                    <span>
                      点选一个候选标题（共 {aiResult.titles.length} 个
                      {aiScope !== "common" && PLATFORM_RULES[aiScope]?.titleMax
                        ? ` · 上限 ${PLATFORM_RULES[aiScope]!.titleMax} 字`
                        : ""}
                      ）
                    </span>
                    <span className="pub-ai-meta">
                      模型：{aiResult.model}
                      {aiResult.usedCover ? " · 已识图" : ""}
                    </span>
                  </div>
                  <div className="pub-ai-title-grid">
                    {aiResult.titles.map((item, idx) => {
                      const active = aiSelectedIdx === idx;
                      const limit =
                        aiScope === "common"
                          ? 30
                          : (PLATFORM_RULES[aiScope]?.titleMax ?? 30);
                      return (
                        <div
                          key={`${idx}-${item.text}`}
                          role="button"
                          tabIndex={0}
                          className={`pub-ai-title-card${active ? " is-selected" : ""}`}
                          onClick={() => setAiSelectedIdx(idx)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setAiSelectedIdx(idx);
                            }
                          }}
                        >
                          <div className="pub-ai-title-head">
                            <span className="pub-ai-angle">
                              #{idx + 1} · {item.angle}
                            </span>
                            <div className="row" style={{ gap: 6 }}>
                              <span className="pub-char-count">
                                {charLen(item.text)}/{limit}
                              </span>
                              <button
                                type="button"
                                className="pub-ai-inline-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  applyAiSelection("title_only", idx);
                                }}
                              >
                                仅用标题
                              </button>
                            </div>
                          </div>
                          <strong>{item.text}</strong>
                          {item.reason ? <small>{item.reason}</small> : null}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: "grid", gap: 6 }}>
                  <div className="pub-ai-section-head">
                    <label className="pub-ai-check">
                      <input
                        type="checkbox"
                        checked={aiApplyBody}
                        onChange={(e) => setAiApplyBody(e.target.checked)}
                      />
                      <span>同时填入简介 / 正文（可直接微调）</span>
                    </label>
                    <span className="pub-char-count">{charLen(aiBodyDraft)} 字</span>
                  </div>
                  <textarea
                    rows={5}
                    className="ops-form-textarea"
                    disabled={!aiApplyBody}
                    value={aiBodyDraft}
                    onChange={(e) => setAiBodyDraft(e.target.value)}
                  />
                </div>

                {aiResult.tags.length ? (
                  <div style={{ display: "grid", gap: 6 }}>
                    <div className="pub-ai-section-head">
                      <label className="pub-ai-check">
                        <input
                          type="checkbox"
                          checked={aiApplyTags}
                          onChange={(e) => setAiApplyTags(e.target.checked)}
                        />
                        <span>
                          同时填入话题标签（已选 {aiSelectedTags.length}/{aiResult.tags.length}）
                        </span>
                      </label>
                    </div>
                    <div className="pub-ai-tag-list">
                      {aiResult.tags.map((tag) => {
                        const selected = aiSelectedTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            disabled={!aiApplyTags}
                            className={`pub-ai-tag-pill${selected ? " is-selected" : ""}`}
                            onClick={() =>
                              setAiSelectedTags((prev) =>
                                prev.includes(tag)
                                  ? prev.filter((t) => t !== tag)
                                  : [...prev, tag],
                              )
                            }
                          >
                            #{tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </>
            ) : !aiLoading ? (
              <div className="pub-cover-empty-note" style={{ textAlign: "center", padding: "24px 16px" }}>
                输入简短主题（或直接沿用当前内容），点击上方「生成 6 个标题与文案」，即可一次性获得 6 个不同角度的候选标题、简介与推荐标签。
              </div>
            ) : null}

            <div className="ui-form-footer">
              <Button disabled={aiLoading} onClick={() => setAiOpen(false)}>
                关闭
              </Button>
              {aiResult ? (
                <>
                  <Button
                    disabled={aiLoading}
                    variant={aiScope === "common" ? "default" : "primary"}
                    onClick={() => applyAiSelection("scope")}
                  >
                    {aiScope === "common"
                      ? "应用到通用设置"
                      : `应用到${legacyPlatformName(aiScope)}`}
                  </Button>
                  {aiScope === "common" && enabledPlatforms.length > 0 ? (
                    <Button
                      variant="primary"
                      disabled={aiLoading}
                      onClick={() => applyAiSelection("sync_all")}
                    >
                      应用并同步到全部平台
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
        </Panel>
      ) : null}

      {previewImg ? (
        <Panel wide title={previewImg.title} onClose={() => setPreviewImg(null)}>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <img
              src={previewImg.src}
              alt={previewImg.title}
              style={{
                maxWidth: "100%",
                maxHeight: "74vh",
                borderRadius: 12,
                objectFit: "contain",
              }}
            />
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
