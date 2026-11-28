import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  api,
  type LegacyPublishEpisodeDetail,
  type LegacyPublishReview,
  type LegacyPublishTask,
} from "../api";
import { LegacyShadow } from "../components/LegacyShadow";
import { LegacyLogo } from "../components/LegacyLogo";
import { LegacyLineChart, type LegacyLinePoint } from "../components/LegacyLineChart";
import { coverUrl, fmt, when } from "../components/publish-format";
import { legacyPlatformName } from "../components/legacy-names";

const STATE_ICON: Record<string, string> = {
  published: "✓",
  scheduled: "◷",
  awaiting_user: "!",
  filled: "!",
  failed: "✕",
  not_logged_in: "✕",
  running: "…",
  planned: "·",
};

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

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <>
      <div className="sec">
        <h2>{title}</h2>
        {note ? <span className="note">{note}</span> : null}
      </div>
      {children}
    </>
  );
}

function ReviewRows({ reviews, siteOn, siteSalesOnly }: {
  reviews: LegacyPublishReview[];
  siteOn: boolean;
  siteSalesOnly: boolean;
}) {
  return (
    <div className="panel">
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th>发布后</th>
              <th className="n">全平台播放</th>
              <th className="n">互动率</th>
              <th>上一期同龄</th>
              <th className="n">对比</th>
              <th className="n">期间涨粉</th>
              {siteOn && !siteSalesOnly ? <th className="n">注册（按期）</th> : null}
            </tr>
          </thead>
          <tbody>
            {reviews.map((review) => (
              <tr key={review.age}>
                <td>
                  <b>第 {review.age} 天</b>
                  {review.partial ? (
                    <span style={{ color: "var(--t3)", fontSize: 12, marginLeft: 6 }}>
                      进行中
                    </span>
                  ) : null}
                </td>
                <td className="n">
                  <b>{fmt(review.views)}</b>
                </td>
                <td className="n">{pct(review.ints, review.views, 1)}</td>
                <td>
                  {review.prev ? (
                    `「${review.prev.nick}」${fmt(review.prev.views)}`
                  ) : (
                    <span style={{ color: "var(--t3)" }}>没有可比的上一期</span>
                  )}
                </td>
                <td className="n">
                  {review.prev && review.prev.views ? (
                    review.views >= review.prev.views ? (
                      <b style={{ color: "var(--good)" }}>
                        {(review.views / review.prev.views).toFixed(1)} 倍
                      </b>
                    ) : (
                      <b style={{ color: "var(--crit)" }}>
                        {pct(review.views, review.prev.views, 0)}
                      </b>
                    )
                  ) : (
                    "–"
                  )}
                </td>
                <td className="n">
                  {review.fans
                    ? `${review.fans > 0 ? "+" : ""}${fmt(review.fans)}`
                    : "–"}
                </td>
                {siteOn && !siteSalesOnly ? (
                  <td className="n">
                    {review.conv ? fmtN(review.conv.reg) : "–"}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function OperationsEpisodePage({ id }: { id: string }) {
  const navigate = useNavigate();
  const [episode, setEpisode] = useState<LegacyPublishEpisodeDetail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      setEpisode(await api.publishLegacyEpisode(id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const [title, subtitle] = useMemo(() => {
    const parts = (episode?.name ?? "").split(/[｜|]/).map((part) => part.trim());
    return [parts[0] ?? "", parts[1] ?? ""];
  }, [episode?.name]);

  const todo = episode?.tasks.filter((task) =>
    ["awaiting_user", "filled"].includes(task.state),
  ) ?? [];
  const platformName = (platform: string) =>
    legacyPlatformName(platform, episode?.siteName);

  const series = useMemo<LegacyLinePoint[]>(() => {
    if (!episode) return [];
    return episode.platforms.map((platform) => ({
      platform,
      name: legacyPlatformName(platform, episode.siteName),
      pts: (episode.samples ?? [])
        .filter(
          (sample) =>
            sample.platform === platform && sample.views != null,
        )
        .map(
          (sample) =>
            [Date.parse(`${sample.ts}:00Z`), sample.views as number] as [number, number],
        ),
    }))
      .filter((item) => item.pts.length)
      .sort((a, b) => b.pts[b.pts.length - 1]![1] - a.pts[a.pts.length - 1]![1]);
  }, [episode]);

  const markPublished = async (task: LegacyPublishTask) => {
    if (!episode) return;
    if (
      !window.confirm(`确认「${task.name}」已经发出去了？`)
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api.updatePublishTask(episode.id, task.platform, {
        state: "published",
      });
      await load();
      setNotice(`${task.name}已标记为已发布。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runSync = async () => {
    if (!episode) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.publishSyncEpisode(episode.id);
      await load();
      setNotice(
        result.changed
          ? `已更新链接和状态。\n${result.table}`
          : "链接和状态没有变化。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runMetrics = async () => {
    if (!episode) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.publishCollectEpisodeMetrics(episode.id);
      await load();
      setNotice(
        result.collected
          ? `已采 ${result.collected} 个平台，播放 ${result.total}。\n${result.lines.join("\n")}`
          : "没有已发布且可采集的平台。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <LegacyShadow>
      <div className="page">
        {error ? (
          <div className="empty" style={{ height: "60vh" }}>
            出错了：{error}
          </div>
        ) : !episode ? (
          <div className="empty" style={{ height: "60vh" }}>
            加载中…
          </div>
        ) : (
          <>
            {notice ? (
              <div
                className="empty"
                style={{
                  minHeight: 0,
                  padding: "8px 0",
                  whiteSpace: "pre-line",
                }}
              >
                {notice}
              </div>
            ) : null}
            <a
              className="back"
              href="#/archive"
              onClick={(event) => {
                event.preventDefault();
                navigate("/publishing");
              }}
            >
              ‹ 档案
            </a>
            <div className="panel ephero">
              {episode.covers.length ? (
                <img src={coverUrl(episode)} alt="" />
              ) : (
                <div />
              )}
              <div>
                <div className="eyebrow">第 {episode.episode ?? ""} 期</div>
                <div className="h1" style={{ margin: "6px 0" }}>
                  {title}
                </div>
                {subtitle ? (
                  <p className="lead" style={{ margin: "0 0 14px" }}>
                    {subtitle}
                  </p>
                ) : null}
                <div
                  style={{
                    display: "flex",
                    gap: 34,
                    flexWrap: "wrap",
                    margin: "6px 0 16px",
                  }}
                >
                  {[
                    ["全平台播放", episode.views > 1 ? fmt(episode.views) : "–"],
                    ["互动", episode.views > 1 ? fmt(episode.inter) : "–"],
                    [
                      "互动率",
                      episode.views > 1
                        ? pct(episode.inter, episode.views, 1)
                        : "–",
                    ],
                    [
                      "已发布",
                      `${episode.tasks.filter((task) => task.state === "published").length}/${episode.tasks.length}`,
                    ],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <div
                        className="lab"
                        style={{ fontSize: 12, color: "var(--t3)" }}
                      >
                        {label}
                      </div>
                      <div className="val">{value}</div>
                    </div>
                  ))}
                </div>
                <dl className="kv">
                  <dt>发布时间</dt>
                  <dd>
                    {episode.publishAt
                      ? when(episode.publishAt)
                      : episode.schedule
                        ? when(episode.schedule)
                        : "立即发布"}
                    {episode.publishAt && episode.schedule ? (
                      <span
                        style={{
                          color: "var(--t3)",
                          fontSize: 12,
                          marginLeft: 8,
                        }}
                      >
                        计划 {when(episode.schedule)}
                      </span>
                    ) : null}
                  </dd>
                  {episode.durationSec ? (
                    <>
                      <dt>时长</dt>
                      <dd>
                        {Math.floor(episode.durationSec / 60)} 分{" "}
                        {Math.round(episode.durationSec % 60)} 秒
                      </dd>
                    </>
                  ) : null}
                  {episode.campaign ? (
                    <>
                      <dt>链接标记</dt>
                      <dd>{episode.campaign}</dd>
                    </>
                  ) : null}
                  <dt>工程里有</dt>
                  <dd>{episode.files.join("、") || "读不到工程目录"}</dd>
                </dl>
                <div className="btns" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="btn pri"
                    disabled={busy}
                    onClick={() => void runSync()}
                  >
                    取链接、对状态
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void runMetrics()}
                  >
                    采这一期的流量
                  </button>
                </div>
              </div>
            </div>

            {todo.length ? (
              <Section title="等你点发布">
                <div className="panel">
                  {todo.map((task) => (
                    <div className="prow" key={task.platform}>
                      <LegacyLogo platform={task.platform} />
                      <span
                        className="n"
                        style={{ width: "auto", marginRight: "auto" }}
                      >
                        {platformName(task.platform) || task.name}
                        <span
                          style={{
                            color: "var(--t3)",
                            marginLeft: 10,
                            fontSize: 12,
                          }}
                        >
                          {task.detail}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void markPublished(task)}
                      >
                        我已发布
                      </button>
                    </div>
                  ))}
                </div>
              </Section>
            ) : null}

            <Section title="各平台">
              <div className="panel">
                <div className="tw">
                  <table>
                    <thead>
                      <tr>
                        <th>平台</th>
                        <th>状态</th>
                        <th>发布</th>
                        <th className="n">播放</th>
                        <th className="n">赞</th>
                        <th className="n">评论</th>
                        <th className="n">收藏</th>
                        <th className="n">转发</th>
                        <th className="n">互动率</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {episode.platforms.map((platform) =>
                        episode.tasks
                          .filter((task) => task.platform === platform)
                          .map((task) => {
                            const metric = task.m;
                            const url = /^https?:\/\//.test(task.url)
                              ? task.url
                              : "";
                            return (
                              <tr key={task.platform}>
                                <td>
                                  <LegacyLogo platform={task.platform} />
                                  {platformName(task.platform) || task.name}
                                </td>
                                <td>
                                  <span
                                    className={`st-chip ${task.state}`}
                                  >
                                    <i>{STATE_ICON[task.state] ?? "·"}</i>
                                    {task.stateCn}
                                  </span>
                                </td>
                                <td
                                  style={{
                                    fontSize: 12.5,
                                    color: "var(--t3)",
                                  }}
                                >
                                  {task.publishedAt
                                    ? task.publishedAt.slice(5, 16)
                                    : "–"}
                                </td>
                                <td className="n">
                                  <b>{fmtN(metric?.views)}</b>
                                </td>
                                <td className="n">{fmtN(metric?.likes)}</td>
                                <td className="n">
                                  {fmtN(metric?.comments)}
                                </td>
                                <td className="n">
                                  {fmtN(metric?.favorites)}
                                </td>
                                <td className="n">
                                  {fmtN(metric?.shares)}
                                </td>
                                <td className="n">
                                  {metric?.views
                                    ? pct(inter(metric), metric.views, 1)
                                    : "–"}
                                </td>
                                <td className="n">
                                  {url ? (
                                    <a
                                      href={url}
                                      target="_blank"
                                      rel="noopener"
                                    >
                                      打开 ↗
                                    </a>
                                  ) : (
                                    <span style={{ color: "var(--t3)" }}>
                                      {(task.detail || "").slice(0, 18)}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          }),
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </Section>

            {episode.reviews.length ? (
              <Section
                title="复盘"
                note="同龄对比：拿上一期发布后同样天数的数据比"
              >
                <ReviewRows
                  reviews={episode.reviews}
                  siteOn={episode.siteOn}
                  siteSalesOnly={episode.siteSalesOnly}
                />
              </Section>
            ) : null}

            <Section title="播放走势" note="每次采样一个点">
              <div className="panel">
                <LegacyLineChart series={series} />
              </div>
            </Section>

            <Section
              title="当时发的文案"
              note={
                episode.snapshotAt
                  ? `存档于 ${when(episode.snapshotAt)}`
                  : "没有存档，显示的是工程目录里现在的内容"
              }
            >
              <div className="panel">
                {episode.platforms.map((platform) =>
                  episode.tasks
                    .filter((task) => task.platform === platform)
                    .map((task) => (
                      <details key={task.platform}>
                        <summary>
                          <LegacyLogo platform={task.platform} />
                          <b>{platformName(task.platform) || task.name}</b>
                          <span>
                            {task.copy?.title ||
                              task.copy?.body.slice(0, 50) ||
                              ""}
                          </span>
                        </summary>
                        {task.copy?.title ? (
                          <div className="copy">
                            <b>{task.copy.title}</b>
                          </div>
                        ) : null}
                        {task.copy?.body ? (
                          <div className="copy">{task.copy.body}</div>
                        ) : null}
                        {task.copy?.tags.length ? (
                          <div
                            style={{
                              marginTop: 8,
                              fontSize: 12.5,
                              color: "var(--t3)",
                            }}
                          >
                            {task.copy.tags.map((tag) => `#${tag}`).join("  ")}
                          </div>
                        ) : null}
                        {task.shot ? (
                          <img
                            className="shot"
                            loading="lazy"
                            src={`/api/publish/episodes/${encodeURIComponent(episode.id)}/shot?p=${encodeURIComponent(task.platform)}`}
                            alt="提交前的页面截图"
                          />
                        ) : null}
                      </details>
                    )),
                )}
              </div>
            </Section>

            <Section title="过程记录">
              <div className="panel">
                <div className="mono">
                  {episode.logs.length
                    ? episode.logs
                        .map((log) => {
                          const result = formatLogResult(log.result);
                          const platformLabel =
                            platformName(log.platform || "") ||
                            log.platform ||
                            "-";
                          return `${when(log.ts)}  ${platformLabel}  ${log.action}  ${result}`;
                        })
                        .join("\n")
                    : "没有记录"}
                </div>
              </div>
            </Section>
          </>
        )}
      </div>
    </LegacyShadow>
  );
}
