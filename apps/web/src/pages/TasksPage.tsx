import { useCallback, useEffect, useMemo, useState } from "react";
import type { Platform } from "@maitian/shared";
import {
  CheckCircleIcon,
  CircleNotchIcon,
  ClockIcon,
  CopyIcon,
  ImagesIcon,
  PlayIcon,
  StopIcon,
  TrashIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import {
  api,
  type AgentRunItem,
  type AttachmentRecord,
  type Job,
  type PersonaSchedule,
  type PublishSchedules,
  type ReviewSnapshot,
} from "../api";
import { usePersona } from "../state/persona";
import { Button, formatDate, formatMoney, PLATFORM_LABELS } from "../components/ui";
import {
  EmptyState,
  FilterTabs,
  Notice,
  Panel,
  SearchBox,
} from "../components/WorkspaceUi";
import { AppleSwitch, PlatformChip } from "../components/PublishUi";
import { PublishSchedulePanel } from "../components/PublishSchedulePanel";

const PLATFORM_OPTIONS: Platform[] = [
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

const COMMON_PLATFORMS: Platform[] = ["xiaohongshu", "douyin", "bilibili"];

const JOB_LABELS: Record<string, string> = {
  "persona.discover": "采集情报",
  "persona.intel_scheduled": "定时情报",
  "persona.benchmarks.refresh": "批量刷新对标",
  "benchmark.sync": "同步单个对标",
  "content.import": "链接导入",
  "content.transcript": "转写与拆解",
  "content.transcript_poll": "等待转写结果",
  "persona.review_scheduled": "生成复盘",
};

const TIMEZONE_OPTIONS = [
  { value: "Asia/Shanghai", label: "北京时间 (Asia/Shanghai)" },
  { value: "Asia/Taipei", label: "台北 (Asia/Taipei)" },
  { value: "Asia/Tokyo", label: "东京 (Asia/Tokyo)" },
  { value: "Asia/Singapore", label: "新加坡 (Asia/Singapore)" },
  { value: "America/Los_Angeles", label: "美西 (America/Los_Angeles)" },
  { value: "America/New_York", label: "美东 (America/New_York)" },
  { value: "Europe/London", label: "伦敦 (Europe/London)" },
  { value: "UTC", label: "UTC" },
] as const;

const STATUS_LABELS: Record<Job["status"], string> = {
  pending: "排队中",
  running: "执行中",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

type ScheduleView = "all" | "intel" | "daemon" | "runs";

function JobStatusIcon({ status }: { status: Job["status"] }) {
  if (status === "running")
    return <CircleNotchIcon className="is-spinning" size={15} />;
  if (status === "failed") return <WarningCircleIcon size={15} />;
  if (status === "cancelled") return <StopIcon size={15} />;
  if (status === "done") return <CheckCircleIcon size={15} />;
  return <ClockIcon size={15} />;
}

function jobSummary(job: Job): string {
  if (job.status === "failed") return job.lastError || "任务失败";
  if (job.status === "running") return "正在执行，稍后自动刷新";
  if (job.status === "pending") return "已排队，等待执行器领取";
  if (job.status === "cancelled") return "任务已取消";
  const result = job.result as Record<string, unknown> | undefined;
  if (!result) return "已完成";
  if (typeof result.summary === "string") return result.summary;
  if (typeof result.collected === "number")
    return `采集 ${result.collected} 条，生成 ${String(result.recommendations ?? 0)} 条推荐`;
  if (typeof result.posts === "number")
    return `同步 ${result.posts} 条作品，粉丝 ${String(result.followers ?? "—")}`;
  if (result.pending === true) return "已提交，等待转写结果";
  if (result.analysis) return "转写与结构拆解已完成";
  if (typeof result.libraryItem === "object" && result.libraryItem)
    return "链接已导入内容库";
  if (typeof result.benchmark === "object" && result.benchmark)
    return "对标账号已更新";
  return "已完成";
}

export function TasksPage() {
  const { current } = usePersona();
  const [view, setView] = useState<ScheduleView>("all");
  const [schedule, setSchedule] = useState<PersonaSchedule | null>(null);
  const [form, setForm] = useState<{
    enabled: boolean;
    intelTime: string;
    reviewTime: string;
    timezone: string;
    platforms: Platform[];
  }>({
    enabled: false,
    intelTime: "08:30",
    reviewTime: "21:00",
    timezone: "Asia/Shanghai",
    platforms: ["douyin", "xiaohongshu"],
  });
  const [pubSchedules, setPubSchedules] = useState<PublishSchedules | null>(
    null,
  );
  const [pubMeta, setPubMeta] = useState<{
    doctorDay?: string;
    metricsDay?: string;
  }>({});
  const [pubLoading, setPubLoading] = useState(true);
  const [reviews, setReviews] = useState<ReviewSnapshot[]>([]);
  const [runs, setRuns] = useState<AgentRunItem[]>([]);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [attachmentsList, setAttachmentsList] = useState<AttachmentRecord[]>([]);
  const [attachmentUsage, setAttachmentUsage] = useState<{
    count: number;
    bytes: number;
    limitBytes: number;
  } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    setPubLoading(true);
    void Promise.all([
      api.publishSchedules(),
      api.publishLegacySystem().catch(() => null),
    ])
      .then(([sched, sys]) => {
        if (!active) return;
        setPubSchedules(sched);
        setPubMeta({
          doctorDay: sys?.health?.doctorDay,
          metricsDay: sys?.health?.metricsDay,
        });
      })
      .catch((reason: Error) => {
        if (!active) return;
        const status = (reason as { status?: number }).status;
        const msg =
          status === 404 || /GET:\/api\/publish\/schedules not found/i.test(reason.message)
            ? "未找到接口 GET /api/publish/schedules：该接口已在当前代码实现，通常是后台 8790 仍运行旧版服务进程所致，请重启后端服务后刷新页面。"
            : reason.message;
        setError((prev) => prev || msg);
      })
      .finally(() => {
        if (active) setPubLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadPersonaTasks = useCallback(async () => {
    if (!current) {
      setSchedule(null);
      setReviews([]);
      setJobs([]);
      setAttachmentUsage(null);
      return;
    }
    const [scheduleResult, reviewResult, jobResult, usage, runResult] =
      await Promise.all([
        api.schedule(current.id),
        api.reviews(current.id),
        api.jobs(current.id),
        api.attachmentUsage(current.id),
        api.agentRuns(current.id, 60).catch(() => ({ items: [] })),
      ]);
    setSchedule(scheduleResult);
    setForm({
      enabled: scheduleResult.enabled,
      intelTime: scheduleResult.intelTime,
      reviewTime: scheduleResult.reviewTime,
      timezone: scheduleResult.timezone || "Asia/Shanghai",
      platforms: scheduleResult.platforms,
    });
    setReviews(reviewResult.items);
    setJobs(jobResult.items);
    setAttachmentUsage(usage);
    setRuns(runResult.items);
  }, [current?.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadPersonaTasks()
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadPersonaTasks]);

  useEffect(() => {
    if (!current) return;
    if (!jobs.some((job) => job.status === "pending" || job.status === "running"))
      return;
    const timer = window.setInterval(() => {
      void api
        .jobs(current.id)
        .then(async (result) => {
          setJobs(result.items);
          if (
            !result.items.some(
              (job) => job.status === "pending" || job.status === "running",
            )
          ) {
            const refreshed = await api.reviews(current.id);
            setReviews(refreshed.items);
          }
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [current?.id, jobs]);

  const filtered = useMemo(
    () =>
      jobs.filter((job) => {
        if (filter !== "all" && job.status !== filter) return false;
        if (!query) return true;
        return [JOB_LABELS[job.type] ?? job.type, job.status, jobSummary(job)]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase());
      }),
    [jobs, filter, query],
  );

  const activeJobsCount = useMemo(
    () =>
      jobs.filter((job) => job.status === "pending" || job.status === "running")
        .length,
    [jobs],
  );

  const scheduleDirty = useMemo(() => {
    if (!schedule) return false;
    const savedPlatforms = [...schedule.platforms].sort().join(",");
    const currentPlatforms = [...form.platforms].sort().join(",");
    return (
      schedule.enabled !== form.enabled ||
      schedule.intelTime !== form.intelTime ||
      schedule.reviewTime !== form.reviewTime ||
      (schedule.timezone || "Asia/Shanghai") !== form.timezone ||
      savedPlatforms !== currentPlatforms
    );
  }, [schedule, form]);

  const timezoneChoices = useMemo(() => {
    const exists = TIMEZONE_OPTIONS.some((opt) => opt.value === form.timezone);
    return exists
      ? TIMEZONE_OPTIONS
      : [
          { value: form.timezone, label: form.timezone },
          ...TIMEZONE_OPTIONS,
        ];
  }, [form.timezone]);

  const togglePlatform = (platform: Platform) => {
    setForm((value) => ({
      ...value,
      platforms: value.platforms.includes(platform)
        ? value.platforms.filter((item) => item !== platform)
        : [...value.platforms, platform],
    }));
  };

  const cleanupOrphanAttachments = async () => {
    if (!current) return;
    setBusy("cleanup");
    setError("");
    try {
      const result = await api.cleanupAttachments(current.id);
      setAttachmentUsage(result.usage);
      setNotice(
        result.removed > 0
          ? `已清理 ${result.removed} 个未引用附件，释放 ${(result.freedBytes / 1024 / 1024).toFixed(2)} MB`
          : "没有需要清理的未引用附件",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const saveSchedule = async () => {
    if (!current) return;
    setSaving(true);
    setError("");
    try {
      const saved = await api.updateSchedule(current.id, form);
      setSchedule(saved);
      setForm({
        enabled: saved.enabled,
        intelTime: saved.intelTime,
        reviewTime: saved.reviewTime,
        timezone: saved.timezone || "Asia/Shanghai",
        platforms: saved.platforms,
      });
      setNotice(saved.enabled ? "定时情报与复盘已开启" : "定时任务已暂停");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const enqueue = async (kind: "discover" | "refresh" | "review") => {
    if (!current) return;
    setBusy(kind);
    setError("");
    try {
      if (kind === "discover")
        await api.enqueueDiscover(current.id, form.platforms);
      if (kind === "refresh") await api.enqueueRefreshBenchmarks(current.id);
      if (kind === "review") await api.runReview(current.id);
      setNotice("任务已加入队列，进度会显示在下方");
      const result = await api.jobs(current.id);
      setJobs(result.items);
      window.setTimeout(() => {
        void Promise.all([
          api.jobs(current.id),
          api.reviews(current.id),
        ]).then(([jobsResult, reviewsResult]) => {
          setJobs(jobsResult.items);
          setReviews(reviewsResult.items);
        });
      }, 1400);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const actJob = async (job: Job, action: "cancel" | "retry") => {
    setBusy(job.id);
    setError("");
    try {
      const saved =
        action === "cancel"
          ? await api.cancelJob(job.id)
          : await api.retryJob(job.id);
      setJobs((prev) =>
        prev.map((item) => (item.id === saved.id ? saved : item)),
      );
      setNotice(action === "cancel" ? "任务已取消" : "任务已重新排队");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const openAttachments = async () => {
    if (!current) return;
    setAttachmentsOpen(true);
    setError("");
    try {
      const res = await api.attachmentsList(current.id, 200);
      setAttachmentsList(res.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const removeAttachment = async (att: AttachmentRecord) => {
    if (!current) return;
    if (
      !window.confirm(
        `确定永久删除图片「${att.name}」？若对话或内容库正文中仍在引用，对应图片将无法显示。`,
      )
    )
      return;
    setBusy(att.id);
    setError("");
    try {
      await api.deleteAttachment(current.id, att.id);
      setAttachmentsList((prev) => prev.filter((item) => item.id !== att.id));
      setAttachmentUsage(await api.attachmentUsage(current.id));
      setNotice("已删除图片附件");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const showIntel = view === "all" || view === "intel";
  const showDaemon = view === "all" || view === "daemon";
  const showRuns = view === "runs";

  return (
    <div className="workspace tasks-workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />

      <div className="tasks-intro">
        <div>
          <span className="workspace-context-label">统一调度与执行队列</span>
          <h2>管理情报复盘调度、后台任务与发布守护进程</h2>
          <p>
            情报采集与每日复盘按创作画像独立调度并进入任务队列；发布守护进程全局运行，负责扫描新计划、回抓链接、72 小时加密采样与登录体检。国内平台始终停在人工确认。
          </p>
        </div>
        {current ? (
          <div className="tasks-storage">
            <span>图片附件</span>
            <strong>
              {attachmentUsage
                ? `${(attachmentUsage.bytes / 1024 / 1024).toFixed(1)} MB`
                : "—"}
            </strong>
            <small>
              {attachmentUsage
                ? `上限 ${(attachmentUsage.limitBytes / 1024 / 1024).toFixed(0)} MB · ${attachmentUsage.count} 张`
                : "本地存档"}
            </small>
            {attachmentUsage && attachmentUsage.count > 0 ? (
              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void openAttachments()}
                >
                  <ImagesIcon size={13} /> 管理
                </Button>
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void cleanupOrphanAttachments()}
                >
                  {busy === "cleanup" ? "清理中…" : "清理未引用"}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="row wrap" style={{ justifyContent: "space-between", gap: 12 }}>
        <FilterTabs
          value={view}
          onChange={(next) => setView(next as ScheduleView)}
          items={[
            { id: "all", label: "全部调度与队列" },
            {
              id: "intel",
              label: "情报与复盘调度",
              count: current ? jobs.length : undefined,
            },
            { id: "daemon", label: "发布守护进程调度" },
            {
              id: "runs",
              label: "Agent 运行记录",
              count: current ? runs.length : undefined,
            },
          ]}
        />
        {activeJobsCount > 0 ? (
          <span className="ops-status is-info">
            <i aria-hidden="true">…</i>
            <span>{activeJobsCount} 个任务执行/排队中</span>
          </span>
        ) : null}
      </div>

      {showIntel ? (
        current ? (
          <section className="dashboard-panel tasks-schedule">
            <header>
              <div>
                <h3>定时情报与复盘</h3>
                <p>
                  开启后由服务端按画像时区在 15 分钟窗口内自动排队一次；错过时间可用“立即采集 / 立即复盘”补跑。
                </p>
              </div>
              <AppleSwitch
                checked={form.enabled}
                onChange={(next) =>
                  setForm((value) => ({ ...value, enabled: next }))
                }
                label={form.enabled ? "已开启定时" : "定时已暂停"}
              />
            </header>

            <div className="tasks-schedule-grid">
              <label className="ops-field">
                <span className="ops-field-label">情报采集时间</span>
                <input
                  className="ops-form-input"
                  type="time"
                  value={form.intelTime}
                  onChange={(event) =>
                    setForm((value) => ({
                      ...value,
                      intelTime: event.target.value,
                    }))
                  }
                />
              </label>

              <label className="ops-field">
                <span className="ops-field-label">复盘生成时间</span>
                <input
                  className="ops-form-input"
                  type="time"
                  value={form.reviewTime}
                  onChange={(event) =>
                    setForm((value) => ({
                      ...value,
                      reviewTime: event.target.value,
                    }))
                  }
                />
              </label>

              <label className="ops-field">
                <span className="ops-field-label">时区</span>
                <select
                  className="ops-form-select"
                  value={form.timezone}
                  onChange={(event) =>
                    setForm((value) => ({
                      ...value,
                      timezone: event.target.value,
                    }))
                  }
                >
                  {timezoneChoices.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="tasks-platforms">
                <div className="tasks-platforms-head">
                  <span className="ops-field-label">
                    采集平台（已选 {form.platforms.length}/{PLATFORM_OPTIONS.length}）
                  </span>
                  <div className="row" style={{ gap: 6 }}>
                    <Button
                      size="sm"
                      variant="ghost"
                      type="button"
                      onClick={() =>
                        setForm((value) => ({
                          ...value,
                          platforms: [...COMMON_PLATFORMS],
                        }))
                      }
                    >
                      常用三家
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      type="button"
                      onClick={() =>
                        setForm((value) => ({
                          ...value,
                          platforms: [...PLATFORM_OPTIONS],
                        }))
                      }
                    >
                      全选
                    </Button>
                  </div>
                </div>
                <div className="ops-chip-group">
                  {PLATFORM_OPTIONS.map((platform) => (
                    <PlatformChip
                      key={platform}
                      platform={platform}
                      label={PLATFORM_LABELS[platform]}
                      selected={form.platforms.includes(platform)}
                      onToggle={() => togglePlatform(platform)}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="tasks-schedule-footer">
              <span>
                {schedule?.lastIntelDay
                  ? `上次情报：${schedule.lastIntelDay}`
                  : "还没有执行过定时情报"}
                {" · "}
                {schedule?.lastReviewDay
                  ? `上次复盘：${schedule.lastReviewDay}`
                  : "还没有执行过复盘"}
                {scheduleDirty ? (
                  <span className="tasks-dirty-badge">有未保存修改</span>
                ) : null}
                {form.platforms.length === 0 ? (
                  <span
                    className="tasks-dirty-badge"
                    style={{ background: "var(--crit-bg)", color: "var(--crit)" }}
                  >
                    请至少选择一个平台
                  </span>
                ) : null}
              </span>
              <div className="ui-actions">
                <Button
                  size="sm"
                  disabled={busy !== null || form.platforms.length === 0}
                  onClick={() => void enqueue("discover")}
                >
                  <PlayIcon size={14} />
                  立即采集
                </Button>
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void enqueue("refresh")}
                >
                  刷新对标
                </Button>
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void enqueue("review")}
                >
                  立即复盘
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={saving || form.platforms.length === 0}
                  onClick={() => void saveSchedule()}
                >
                  {saving ? "保存中…" : "保存调度"}
                </Button>
              </div>
            </div>
          </section>
        ) : (
          <EmptyState
            title="先创建一个创作画像"
            description="情报采集、每日复盘与后台任务队列按画像隔离；全局发布守护进程调度可直接在下方查看与修改。"
          />
        )
      ) : null}

      {showDaemon ? (
        pubSchedules ? (
          <PublishSchedulePanel
            schedules={pubSchedules}
            doctorDay={pubMeta.doctorDay}
            metricsDay={pubMeta.metricsDay}
            onSaved={(next, message) => {
              setPubSchedules(next);
              setNotice(message);
            }}
          />
        ) : pubLoading ? (
          <section className="ops-panel">
            <div className="ui-table-loading">加载发布守护进程调度…</div>
          </section>
        ) : null
      ) : null}

      {showIntel && current ? (
        <div className="tasks-columns">
          <section className="dashboard-panel">
            <header>
              <div>
                <h3>任务队列</h3>
                <p>采集、刷新、同步、导入和定时任务共用一套状态机。</p>
              </div>
              <span className="tasks-count">{jobs.length} 个任务</span>
            </header>
            <div className="tasks-toolbar">
              <SearchBox value={query} onChange={setQuery} placeholder="搜索任务" />
              <FilterTabs
                value={filter}
                onChange={setFilter}
                items={[
                  { id: "all", label: "全部", count: jobs.length },
                  {
                    id: "running",
                    label: "执行中",
                    count: jobs.filter((job) => job.status === "running").length,
                  },
                  {
                    id: "pending",
                    label: "排队",
                    count: jobs.filter((job) => job.status === "pending").length,
                  },
                  {
                    id: "failed",
                    label: "失败",
                    count: jobs.filter((job) => job.status === "failed").length,
                  },
                ]}
              />
            </div>
            {loading ? (
              <div className="ui-table-loading">加载任务…</div>
            ) : filtered.length ? (
              <div className="tasks-list">
                {filtered.map((job) => (
                  <article className="task-row" key={job.id}>
                    <span className={`task-status task-${job.status}`}>
                      <JobStatusIcon status={job.status} />
                      {STATUS_LABELS[job.status]}
                    </span>
                    <div className="task-main">
                      <strong>{JOB_LABELS[job.type] ?? job.type}</strong>
                      <small>
                        创建 {formatDate(job.createdAt)}
                        {job.finishedAt ? ` · 完成 ${formatDate(job.finishedAt)}` : ""}
                      </small>
                      <p>{jobSummary(job)}</p>
                      <details>
                        <summary>查看参数与结果</summary>
                        <pre>
                          {JSON.stringify(
                            { payload: job.payload, result: job.result },
                            null,
                            2,
                          )}
                        </pre>
                      </details>
                    </div>
                    <div className="task-actions">
                      <small>尝试 {job.attempts} 次</small>
                      {job.status === "pending" || job.status === "running" ? (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy === job.id}
                          onClick={() => void actJob(job, "cancel")}
                        >
                          取消
                        </Button>
                      ) : null}
                      {job.status === "failed" || job.status === "cancelled" ? (
                        <Button
                          size="sm"
                          disabled={busy === job.id}
                          onClick={() => void actJob(job, "retry")}
                        >
                          重试
                        </Button>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState
                title={query ? "没有匹配的任务" : "还没有任务"}
                description="用上面的“立即采集 / 刷新对标 / 立即复盘”创建第一个任务。"
              />
            )}
          </section>

          <section className="dashboard-panel">
            <header>
              <div>
                <h3>复盘快照</h3>
                <p>每天一条，记录推荐、采集、对标和内容库的关键数字。</p>
              </div>
              <span className="tasks-count">{reviews.length} 天</span>
            </header>
            {reviews.length ? (
              <div className="review-list">
                {reviews.map((review) => (
                  <article key={review.id}>
                    <header>
                      <strong>{review.day}</strong>
                      <time>{formatDate(review.createdAt)}</time>
                    </header>
                    <p>{review.summary}</p>
                    <details>
                      <summary>查看数据</summary>
                      <pre>{JSON.stringify(review.metrics, null, 2)}</pre>
                    </details>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState
                title="还没有复盘"
                description="点“立即复盘”生成第一条，或开启定时复盘。"
              />
            )}
          </section>
        </div>
      ) : null}

      {showRuns ? (
        current ? (
          <section className="ops-panel" style={{ gap: 14 }}>
            <div className="ops-panel-head" style={{ marginBottom: 0 }}>
              <div>
                <h3>Agent 运行记录与 Token 消耗</h3>
                <p>
                  记录每次对话执行的模型、工具调用轨迹、Token 用量与估算费用（仅统计新产生的运行记录）。
                </p>
              </div>
              <span className="tasks-count">
                {runs.length} 次 ·{" "}
                {runs
                  .reduce((sum, r) => sum + (r.totalTokens || 0), 0)
                  .toLocaleString("en-US")}{" "}
                tokens ·{" "}
                {formatMoney(runs.reduce((sum, r) => sum + (r.costUsd || 0), 0))}
              </span>
            </div>
            {runs.length ? (
              <div className="tasks-list">
                {runs.map((run) => (
                  <article className="task-row" key={run.id}>
                    <span
                      className={`task-status task-${run.status === "done" || run.status === "failed" || run.status === "cancelled" || run.status === "running" ? run.status : "pending"}`}
                    >
                      {run.status === "done"
                        ? "已完成"
                        : run.status === "failed"
                          ? "失败"
                          : run.status === "cancelled"
                            ? "已取消"
                            : "运行中"}
                    </span>
                    <div className="task-main">
                      <strong>{run.goal || "未命名对话"}</strong>
                      <small>
                        {run.model || "未知模型"} · {formatDate(run.createdAt)}
                        {run.totalTokens > 0
                          ? ` · ${run.totalTokens.toLocaleString("en-US")} tokens (入 ${run.promptTokens} / 出 ${run.completionTokens})`
                          : ""}
                        {run.costUsd > 0 ? ` · ${formatMoney(run.costUsd)}` : ""}
                      </small>
                      {run.result ? (
                        <p>{run.result.replace(/\s+/g, " ").slice(0, 140)}</p>
                      ) : null}
                      {run.toolCalls.length ? (
                        <details>
                          <summary>
                            查看工具调用轨迹（{run.toolCalls.length} 条事件）
                          </summary>
                          <pre>{JSON.stringify(run.toolCalls, null, 2)}</pre>
                        </details>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState
                title="还没有 Agent 运行记录"
                description="在「Agent 情报台」发起对话后，这里会自动记录模型、工具调用与 Token 消耗。"
              />
            )}
          </section>
        ) : (
          <EmptyState
            title="先创建一个创作画像"
            description="Agent 运行记录按创作画像隔离。"
          />
        )
      ) : null}

      {attachmentsOpen ? (
        <Panel
          title="图片附件管理"
          description="包含当前画像在 Agent 对话与内容库 Markdown 编辑器中上传的全部本地图片。"
          wide
          onClose={() => setAttachmentsOpen(false)}
        >
          {attachmentsList.length ? (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
                gap: 12,
              }}
            >
              {attachmentsList.map((att) => (
                <article
                  key={att.id}
                  style={{
                    border: "1px solid var(--line)",
                    borderRadius: 12,
                    overflow: "hidden",
                    background: "var(--bg)",
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  <img
                    src={att.url}
                    alt={att.name}
                    loading="lazy"
                    style={{
                      width: "100%",
                      aspectRatio: "4 / 3",
                      objectFit: "cover",
                      display: "block",
                      background: "#fff",
                    }}
                  />
                  <div style={{ padding: "8px 10px", display: "grid", gap: 4 }}>
                    <strong
                      title={att.name}
                      style={{
                        fontSize: 12,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {att.name || att.id}
                    </strong>
                    <small style={{ fontSize: 11, color: "var(--t3)" }}>
                      {att.conversationId === "library" ? "内容库" : "对话"} ·{" "}
                      {(att.bytes / 1024).toFixed(0)} KB
                    </small>
                    <div className="row" style={{ gap: 4, marginTop: 2 }}>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(`![${att.name || "图片"}](${att.url})`)
                            .then(() => setNotice("已复制 Markdown 图片语法"));
                        }}
                      >
                        <CopyIcon size={12} /> 复制
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === att.id}
                        onClick={() => void removeAttachment(att)}
                        style={{ marginLeft: "auto", color: "var(--crit)" }}
                      >
                        <TrashIcon size={12} />
                      </Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState title="没有图片附件" description="上传的图片会显示在这里。" />
          )}
        </Panel>
      ) : null}
    </div>
  );
}
