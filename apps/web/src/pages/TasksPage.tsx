import { useCallback, useEffect, useMemo, useState } from "react";
import type { Platform } from "@maitian/shared";
import {
  CheckCircleIcon,
  CircleNotchIcon,
  ClockIcon,
  PlayIcon,
  SparkleIcon,
  StopIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import {
  api,
  type Job,
  type PersonaSchedule,
  type ReviewSnapshot,
} from "../api";
import { usePersona } from "../state/persona";
import {
  Button,
  formatDate,
  PLATFORM_LABELS,
} from "../components/ui";
import {
  EmptyState,
  FilterTabs,
  Notice,
  SearchBox,
} from "../components/WorkspaceUi";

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

const STATUS_LABELS: Record<Job["status"], string> = {
  pending: "排队中",
  running: "执行中",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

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
  const [schedule, setSchedule] = useState<PersonaSchedule | null>(null);
  const [form, setForm] = useState<{
    enabled: boolean;
    intelTime: string;
    reviewTime: string;
    platforms: Platform[];
  }>({
    enabled: false,
    intelTime: "08:30",
    reviewTime: "21:00",
    platforms: ["douyin", "xiaohongshu"],
  });
  const [reviews, setReviews] = useState<ReviewSnapshot[]>([]);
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

  const load = useCallback(async () => {
    if (!current) return;
    const [scheduleResult, reviewResult, jobResult, usage] =
      await Promise.all([
        api.schedule(current.id),
        api.reviews(current.id),
        api.jobs(current.id),
        api.attachmentUsage(current.id),
      ]);
    setSchedule(scheduleResult);
    setForm({
      enabled: scheduleResult.enabled,
      intelTime: scheduleResult.intelTime,
      reviewTime: scheduleResult.reviewTime,
      platforms: scheduleResult.platforms,
    });
    setReviews(reviewResult.items);
    setJobs(jobResult.items);
    setAttachmentUsage(usage);
  }, [current?.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void load()
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);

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

  const saveSchedule = async () => {
    if (!current) return;
    setSaving(true);
    setError("");
    try {
      const saved = await api.updateSchedule(current.id, form);
      setSchedule(saved);
      setNotice(saved.enabled ? "定时情报与复盘已开启" : "定时任务已暂停");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const enqueue = async (
    kind: "discover" | "refresh" | "review",
  ) => {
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

  if (!current)
    return <EmptyState title="先创建一个创作画像" description="任务和调度按画像隔离。" />;

  return (
    <div className="workspace tasks-workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <div className="tasks-intro">
        <div>
          <span className="workspace-context-label">任务管理管什么</span>
          <p>
            管后台执行器里的排队、运行、失败、重试和取消；也管每个画像什么时候自动采集情报、什么时候生成复盘。它不是发布队列，国内平台仍然停在人工确认。
          </p>
        </div>
        <div className="tasks-storage">
          会话图片
          <strong>
            {attachmentUsage
              ? (attachmentUsage.bytes / 1024 / 1024).toFixed(1) + " MB"
              : "—"}
          </strong>
          <small>
            {attachmentUsage
              ? `上限 ${(attachmentUsage.limitBytes / 1024 / 1024).toFixed(0)} MB · ${attachmentUsage.count} 张`
              : "本地存档"}
          </small>
        </div>
      </div>

      <section className="dashboard-panel tasks-schedule">
        <header>
          <div>
            <h3>定时情报与复盘</h3>
            <p>
              开启后由 API 进程按画像时区在 15 分钟窗口内排队一次；错过时间用“立即采集/立即复盘”补跑。
            </p>
          </div>
          <Button
            size="sm"
            variant={form.enabled ? "default" : "primary"}
            onClick={() =>
              setForm((value) => ({ ...value, enabled: !value.enabled }))
            }
          >
            {form.enabled ? "暂停定时" : "开启定时"}
          </Button>
        </header>
        <div className="tasks-schedule-grid">
          <label>
            <span>情报采集时间</span>
            <input
              type="time"
              value={form.intelTime}
              onChange={(event) =>
                setForm((value) => ({ ...value, intelTime: event.target.value }))
              }
            />
          </label>
          <label>
            <span>复盘生成时间</span>
            <input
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
          <div className="tasks-platforms">
            <span>采集平台</span>
            <div>
              {PLATFORM_OPTIONS.map((platform) => (
                <label key={platform}>
                  <input
                    type="checkbox"
                    checked={form.platforms.includes(platform)}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        platforms: event.target.checked
                          ? [...value.platforms, platform]
                          : value.platforms.filter((item) => item !== platform),
                      }))
                    }
                  />
                  {PLATFORM_LABELS[platform]}
                </label>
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
          </span>
          <div className="ui-actions">
            <Button
              size="sm"
              disabled={busy !== null}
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
                  <span className={"task-status task-" + job.status}>
                    <JobStatusIcon status={job.status} />
                    {STATUS_LABELS[job.status]}
                  </span>
                  <div className="task-main">
                    <strong>{JOB_LABELS[job.type] ?? job.type}</strong>
                    <small>
                      创建 {formatDate(job.createdAt)}
                      {job.finishedAt ? " · 完成 " + formatDate(job.finishedAt) : ""}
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
    </div>
  );
}
