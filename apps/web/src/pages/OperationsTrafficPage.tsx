import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  ArrowsClockwiseIcon,
  ChartLineUpIcon,
  CopyIcon,
  DownloadSimpleIcon,
  FileTextIcon,
  PaperPlaneTiltIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import {
  api,
  type LegacyPublishEpisode,
  type LegacyPublishTraffic,
} from "../api";
import { LegacyLogo } from "../components/LegacyLogo";
import {
  LegacyLineChart,
  type LegacyLinePoint,
} from "../components/LegacyLineChart";
import { Button } from "../components/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FilterTabs, Notice, Panel } from "../components/WorkspaceUi";
import { coverUrl, fmt, when } from "../components/publish-format";
import {
  legacyPlatformName,
  LEGACY_PLATFORM_NAMES,
} from "../components/legacy-names";
import type { Page } from "../navigation";

const fmtN = (value: number | null | undefined): string =>
  value == null ? "–" : fmt(value);
const pct = (a: number, b: number, digits = 0): string =>
  b ? `${((a / b) * 100).toFixed(digits)}%` : "–";
const sgn = (value: number): string =>
  `${value > 0 ? "+" : ""}${fmt(value)}`;

function inter(metric: LegacyPublishEpisode["tasks"][number]["m"]): number {
  if (!metric) return 0;
  return (
    (metric.likes ?? 0) +
    (metric.comments ?? 0) +
    (metric.favorites ?? 0) +
    (metric.shares ?? 0)
  );
}

function episodeMetric(episode: LegacyPublishEpisode, platform: string) {
  return episode.tasks.find((task) => task.platform === platform)?.m ?? null;
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <div className="ops-sec">
        <h2>{title}</h2>
        {note != null ? <span>{note}</span> : null}
      </div>
      {children}
    </>
  );
}

function EpisodeChip({
  episode,
  onOpen,
}: {
  episode: LegacyPublishEpisode;
  onOpen: (id: string) => void;
}) {
  return (
    <a
      href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
      title={episode.name}
      onClick={(event) => {
        event.preventDefault();
        onOpen(episode.id);
      }}
    >
      <span className="ops-ep-chip">
        {episode.covers.length ? (
          <img src={coverUrl(episode)} alt="" />
        ) : (
          <i />
        )}
        <span>
          <b>{episode.nick}</b>
          <small>
            {episode.episode ? `第 ${episode.episode} 期 · ` : ""}
            {when(episode.schedule || episode.createdAt).split(" ")[0]}
          </small>
        </span>
      </span>
    </a>
  );
}

function FollowersTable({
  platforms,
  PN,
  latest,
  gainN,
  showDays = true,
}: {
  platforms: string[];
  PN: Record<string, string>;
  latest: (platform: string) => { day: string; total: number; n: number } | null;
  gainN: (platform: string, days: number) => number | null;
  showDays?: boolean;
}) {
  const rows = platforms
    .map((platform) => ({ platform, row: latest(platform) }))
    .filter(
      (
        item,
      ): item is {
        platform: string;
        row: { day: string; total: number; n: number };
      } => Boolean(item.row),
    );
  if (!rows.length) {
    return (
      <div className="ops-panel">
        <div className="ops-inline-empty">还没有粉丝记录，点上方「采集粉丝」获取首日数据。</div>
      </div>
    );
  }
  return (
    <Table variant="card">
      <TableHeader>
        <TableRow>
          <TableHead>平台</TableHead>
          <TableHead align="right">当前粉丝</TableHead>
          <TableHead align="right">今日</TableHead>
          <TableHead align="right">近 7 天</TableHead>
          <TableHead align="right">近 30 天</TableHead>
          {showDays ? <TableHead align="right">已记录</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ platform, row }) => (
          <TableRow key={platform}>
            <TableCell>
              <span className="row" style={{ gap: 8 }}>
                <LegacyLogo platform={platform} size={20} />
                <span className="font-medium">{PN[platform] ?? platform}</span>
              </span>
            </TableCell>
            <TableCell align="right">
              <b>{fmt(row.total)}</b>
            </TableCell>
            {[1, 7, 30].map((days) => {
              const value = gainN(platform, days);
              return (
                <TableCell align="right" key={days}>
                  {value == null ? (
                    <span className="faint">–</span>
                  ) : (
                    <span
                      className={
                        value > 0
                          ? "ops-delta-pill up"
                          : value < 0
                            ? "ops-delta-pill down"
                            : "faint"
                      }
                    >
                      {sgn(value)}
                    </span>
                  )}
                </TableCell>
              );
            })}
            {showDays ? <TableCell align="right" className="muted">{row.n} 天</TableCell> : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function AccountTrafficView({
  data,
  PN,
  latest,
  gainN,
  page,
  setPage,
  onLogin,
  busy,
  demo,
}: {
  data: LegacyPublishTraffic;
  PN: Record<string, string>;
  latest: (platform: string) => { day: string; total: number; n: number } | null;
  gainN: (platform: string, days: number) => number | null;
  page: number;
  setPage: (page: number) => void;
  onLogin: (id: string) => void;
  busy: boolean;
  demo?: boolean;
}) {
  const traffic = data.accountTraffic;
  if (!traffic) return null;
  const { accounts, videos, statuses, history } = traffic;
  const name = (id: string) =>
    accounts.find((account) => account.id === id)?.name ?? id;
  const platform = (id: string) =>
    accounts.find((account) => account.id === id)?.platform ?? id;
  const pageCount = Math.max(1, Math.ceil(videos.length / 50));
  const current = Math.min(page, pageCount - 1);
  const rows = videos.slice(current * 50, (current + 1) * 50);
  const total = (key: "views" | "likes") =>
    statuses.every((status) => status.syncedAt) &&
    videos.every((video) => video[key] != null)
      ? videos.reduce((sum, video) => sum + (video[key] ?? 0), 0)
      : null;
  const lines: LegacyLinePoint[] = accounts
    .map((account) => ({
      platform: account.platform,
      name: account.name,
      pts: history
        .filter((row) => row.platform === account.id && row.views != null)
        .map(
          (row) =>
            [
              Date.parse(`${row.day}T12:00:00+08:00`),
              row.views as number,
            ] as [number, number],
        ),
    }))
    .filter((line) => line.pts.length > 1);

  return (
    <>
      <div className="ops-grid-3">
        <div className="ops-panel ops-tile">
          <div className="lab">已采作品数</div>
          <div className="val">{fmt(videos.length)}</div>
          <div className="sub">{statuses.length} 个监控账号</div>
        </div>
        <div className="ops-panel ops-tile">
          <div className="lab">累计播放</div>
          <div className="val">{fmtN(total("views"))}</div>
          <div className="sub">全部账号同步完整后汇总</div>
        </div>
        <div className="ops-panel ops-tile">
          <div className="lab">累计点赞</div>
          <div className="val">{fmtN(total("likes"))}</div>
          <div className="sub">独立统计，不创建待发任务</div>
        </div>
      </div>

      <Section title="账号同步状态">
        <Table variant="card">
          <TableHeader>
            <TableRow>
              <TableHead>账号</TableHead>
              <TableHead align="right">作品</TableHead>
              <TableHead>上次成功</TableHead>
              <TableHead>采集结果</TableHead>
              <TableHead align="right" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {statuses.map((status) => (
              <TableRow key={status.id}>
                <TableCell>
                  <span className="row" style={{ gap: 8 }}>
                    <LegacyLogo platform={platform(status.id)} size={20} />
                    <span className="font-medium">{name(status.id)}</span>
                  </span>
                </TableCell>
                <TableCell align="right">{fmt(status.count)}</TableCell>
                <TableCell className="muted">{when(status.syncedAt) || "未采集"}</TableCell>
                <TableCell role="status" style={{ color: status.error ? "var(--crit)" : "var(--t2)" }}>
                  {status.error || (status.syncedAt ? "已采集" : "未采集")}
                </TableCell>
                <TableCell align="right">
                  {!demo && traffic.direct && status.id.startsWith("bilibili@") ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => onLogin(status.id)}
                    >
                      打开登录页
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      <Section title="账号作品明细" note={videos.length ? `共 ${videos.length} 条` : ""}>
        {rows.length ? (
          <Table variant="card">
            <TableHeader>
              <TableRow>
                <TableHead>作品</TableHead>
                <TableHead>账号</TableHead>
                <TableHead>发布</TableHead>
                <TableHead align="right">播放</TableHead>
                <TableHead align="right">赞</TableHead>
                <TableHead align="right">评论</TableHead>
                <TableHead align="right">收藏</TableHead>
                <TableHead align="right">转发</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((video) => {
                const url = /^https?:\/\//.test(video.url) ? video.url : "";
                return (
                  <TableRow key={`${video.platform}-${video.id}`}>
                    <TableCell style={{ maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis" }}>
                      {url ? (
                        <a
                          className="ops-link"
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {video.title}
                        </a>
                      ) : (
                        video.title
                      )}
                    </TableCell>
                    <TableCell>{name(video.platform)}</TableCell>
                    <TableCell className="muted">
                      {when(video.publishedAt).split(" ")[0] || "–"}
                    </TableCell>
                    <TableCell align="right">
                      <b>{fmtN(video.views)}</b>
                    </TableCell>
                    <TableCell align="right">{fmtN(video.likes)}</TableCell>
                    <TableCell align="right">{fmtN(video.comments)}</TableCell>
                    <TableCell align="right">{fmtN(video.favorites)}</TableCell>
                    <TableCell align="right">{fmtN(video.shares)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <div className="ops-panel">
            <div className="ops-inline-empty">还没有账号作品数据，点击上方「采集账号流量」开始同步。</div>
          </div>
        )}
      </Section>

      {pageCount > 1 ? (
        <div className="row" style={{ justifyContent: "center" }}>
          <Button
            size="sm"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            上一页
          </Button>
          <span className="muted" style={{ fontSize: 12.5 }}>
            第 {current + 1} / {pageCount} 页
          </span>
          <Button
            size="sm"
            disabled={current === pageCount - 1}
            onClick={() => setPage(current + 1)}
          >
            下一页
          </Button>
        </div>
      ) : null}

      {lines.length ? (
        <Section title="累计播放走势">
          <div className="ops-panel">
            <LegacyLineChart series={lines} />
          </div>
        </Section>
      ) : null}

      <Section title="粉丝" note="每天采一次">
        <FollowersTable
          platforms={data.platforms}
          PN={PN}
          latest={latest}
          gainN={gainN}
          showDays={false}
        />
      </Section>
    </>
  );
}

export function OperationsTrafficPage({
  demo = false,
  onNavigate,
}: {
  demo?: boolean;
  onNavigate: (page: Page) => void;
}) {
  const navigate = useNavigate();
  const [data, setData] = useState<LegacyPublishTraffic | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<"projects" | "account">("projects");
  const [rangeDays, setRangeDays] = useState<"all" | "7" | "30" | "90">("all");
  const [pickId, setPickId] = useState("");
  const [accountPage, setAccountPage] = useState(0);
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const [weeklyText, setWeeklyText] = useState("");
  const [weeklyLoading, setWeeklyLoading] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const value = await api.publishLegacyTraffic();
      setData(value);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const PN = useMemo(() => ({ ...LEGACY_PLATFORM_NAMES }), []);

  const F = useMemo(() => {
    const out: Record<string, Record<string, number>> = {};
    for (const row of data?.followers ?? []) {
      if (row.total == null) continue;
      (out[row.platform] ??= {})[row.day] = row.total;
    }
    return out;
  }, [data]);

  const latest = useCallback(
    (platform: string) => {
      const days = Object.keys(F[platform] ?? {}).sort();
      return days.length
        ? {
            day: days[days.length - 1]!,
            total: F[platform]![days[days.length - 1]!]!,
            n: days.length,
          }
        : null;
    },
    [F],
  );

  const shanghaiDay = (ms: number) =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(
      new Date(ms),
    );

  const gainN = useCallback(
    (platform: string, days: number) => {
      const map = F[platform];
      if (!map) return null;
      const keys = Object.keys(map).sort();
      if (keys.length < 2) return null;
      const anchor = keys[keys.length - 1]!;
      const anchorMs = Date.parse(`${anchor}T12:00:00+08:00`);
      if (!Number.isFinite(anchorMs)) return null;
      const target = shanghaiDay(anchorMs - days * 864e5);
      // Use exact target day if present; otherwise nearest snapshot on or before target for >1d windows.
      let baseDay: string | null = map[target] != null ? target : null;
      if (!baseDay && days === 1) {
        const prev = keys[keys.length - 2]!;
        if (anchorMs - Date.parse(`${prev}T12:00:00+08:00`) <= 2 * 864e5) {
          baseDay = prev;
        }
      } else if (!baseDay) {
        for (let i = keys.length - 2; i >= 0; i--) {
          if (keys[i]! <= target) {
            baseDay = keys[i]!;
            break;
          }
        }
      }
      return baseDay && map[baseDay] != null ? map[anchor]! - map[baseDay]! : null;
    },
    [F],
  );

  const openWeekly = async () => {
    setWeeklyOpen(true);
    setWeeklyLoading(true);
    setError("");
    try {
      const res = await api.publishWeeklyReview();
      setWeeklyText(res.text);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWeeklyLoading(false);
    }
  };

  const pushWeeklyFeishu = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.sendPublishWeeklyReview(true);
      setWeeklyText(res.text);
      setNotice("本周发布战报已推送至飞书。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = (list: LegacyPublishEpisode[], platforms: string[]) => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const headers = [
      "期数ID",
      "名称",
      "发布时间",
      "总播放",
      "总互动",
      "互动率",
      ...platforms.map((p) => `${PN[p] ?? p}_播放`),
    ];
    const rows = list.map((ep) => [
      ep.id,
      ep.name,
      ep.publishAt || ep.schedule || ep.createdAt,
      ep.views,
      ep.inter,
      ep.views ? `${((ep.inter / ep.views) * 100).toFixed(2)}%` : "0%",
      ...platforms.map((p) => episodeMetric(ep, p)?.views ?? 0),
    ]);
    const csv =
      "\uFEFF" +
      [headers, ...rows].map((row) => row.map(esc).join(",")).join("\r\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `maitian-traffic-${shanghaiDay(Date.now())}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const runMetrics = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.publishCollectMetrics();
      await load();
      setNotice(
        `已采集 ${result.collected} 条记录，覆盖 ${result.episodes} 期，合计播放 ${fmt(result.total)}。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runFollowers = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.publishCollectFollowers();
      await load();
      const count = Object.keys(result).length;
      setNotice(count ? `已更新 ${count} 个平台的粉丝数据。` : "没有可采集的平台。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runAccountTraffic = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const rows = await api.publishCollectAccountTraffic();
      await load();
      const ok = rows.filter((r) => !r.error).length;
      setNotice(`账号作品采集完成：${ok}/${rows.length} 个账号成功。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runAccountLogin = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      const result = await api.publishAccountLogin(id);
      setNotice(`已在专用 Chrome 打开「${result.name}」的登录页。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openEpisode = (id: string) =>
    navigate(`/publishing?view=${encodeURIComponent(`#/ep/${id}`)}`);

  if (error && !data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <h3>加载流量与粉丝失败</h3>
        <p>{error}</p>
        <Button onClick={() => void load()}>重试</Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <p>正在加载流量与粉丝数据…</p>
      </div>
    );
  }

  const allLiveEpisodes = data.episodes.filter((episode) => episode.views > 1);
  const episodes =
    rangeDays === "all"
      ? allLiveEpisodes
      : allLiveEpisodes.filter((ep) => {
          const ts = Date.parse(ep.publishAt || ep.schedule || ep.createdAt || "");
          if (!Number.isFinite(ts)) return true;
          return Date.now() - ts <= Number(rangeDays) * 864e5;
        });
  const PL = data.platforms;
  const hasAccounts = Boolean(data.accountTraffic?.statuses.length);
  const showAccount = hasAccounts && source === "account";
  const selected =
    episodes.find((episode) => episode.id === pickId) ?? episodes[0] ?? null;
  const allViews = episodes.reduce((total, ep) => total + ep.views, 0);
  const allInter = episodes.reduce((total, ep) => total + ep.inter, 0);
  const byPlatform = PL.map((platform) => ({
    p: platform,
    v: episodes.reduce(
      (total, ep) => total + (episodeMetric(ep, platform)?.views ?? 0),
      0,
    ),
  })).sort((a, b) => b.v - a.v);

  return (
    <div className="ops-page">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />

      <div className="ops-toolbar">
        <div className="ops-toolbar-left">
          <FilterTabs
            value={showAccount ? "account" : "projects"}
            onChange={(next) => setSource(next as "projects" | "account")}
            items={[
              { id: "projects", label: "发布工程", count: episodes.length },
              ...(hasAccounts
                ? [
                    {
                      id: "account",
                      label: "账号作品",
                      count: data.accountTraffic?.videos.length ?? 0,
                    },
                  ]
                : []),
            ]}
          />
          {!showAccount ? (
            <FilterTabs
              value={rangeDays}
              onChange={(next) => setRangeDays(next as "all" | "7" | "30" | "90")}
              items={[
                { id: "all", label: "全部" },
                { id: "7", label: "近 7 天" },
                { id: "30", label: "近 30 天" },
                { id: "90", label: "近 90 天" },
              ]}
            />
          ) : null}
        </div>
        <div className="ops-toolbar-right">
          {!showAccount ? (
            <>
              <Button size="sm" onClick={() => void openWeekly()}>
                <FileTextIcon size={14} /> 周报
              </Button>
              {episodes.length ? (
                <Button size="sm" onClick={() => exportCsv(episodes, PL)}>
                  <DownloadSimpleIcon size={14} /> 导出 CSV
                </Button>
              ) : null}
            </>
          ) : null}
          {!demo ? (
            showAccount ? (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void runAccountTraffic()}
                >
                  <ArrowsClockwiseIcon
                    size={14}
                    className={busy ? "is-spinning" : ""}
                  />
                  采集账号流量
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void runFollowers()}
                >
                  <UsersThreeIcon size={14} />
                  采集粉丝
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void runMetrics()}
                >
                  <ArrowsClockwiseIcon
                    size={14}
                    className={busy ? "is-spinning" : ""}
                  />
                  采集工程流量
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void runFollowers()}
                >
                  <UsersThreeIcon size={14} />
                  采集粉丝
                </Button>
              </>
            )
          ) : null}
        </div>
      </div>

      {showAccount ? (
        <AccountTrafficView
          data={data}
          PN={PN}
          latest={latest}
          gainN={gainN}
          page={accountPage}
          setPage={setAccountPage}
          onLogin={(id) => void runAccountLogin(id)}
          busy={busy}
          demo={demo}
        />
      ) : !episodes.length ? (
        <>
          <div className="ops-panel ops-empty-hero">
            <div className="ops-empty-icon">
              <ChartLineUpIcon size={28} weight="duotone" />
            </div>
            <h3>还没有采到期数播放数据</h3>
            <p>
              当发布工程至少有 1 个平台处于「已发布」状态后，守护进程每天 10:00
              会自动采集播放、互动与粉丝；你也可以手动点上方按钮立即采一次。
            </p>
            <div className="ops-empty-actions">
              {!demo ? (
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => void runMetrics()}
                >
                  立即采一次流量
                </Button>
              ) : null}
              <Button onClick={() => onNavigate("publishing")}>
                前往发布中心
              </Button>
              {hasAccounts ? (
                <Button variant="ghost" onClick={() => setSource("account")}>
                  查看账号作品流量
                </Button>
              ) : null}
            </div>
          </div>
          {data.followers.length ? (
            <Section title="粉丝记录" note="每天采一次">
              <FollowersTable
                platforms={PL}
                PN={PN}
                latest={latest}
                gainN={gainN}
              />
            </Section>
          ) : null}
        </>
      ) : (
        <>
          <div className="ops-grid-4">
            <div className="ops-panel ops-tile">
              <div className="lab">累计播放</div>
              <div className="val">{fmt(allViews)}</div>
              <div className="sub">{episodes.length} 期合计</div>
            </div>
            <div className="ops-panel ops-tile">
              <div className="lab">累计互动</div>
              <div className="val">{fmt(allInter)}</div>
              <div className="sub">互动率 {pct(allInter, allViews, 1)}</div>
            </div>
            <div className="ops-panel ops-tile">
              <div className="lab">平均每期播放</div>
              <div className="val">{fmt(allViews / episodes.length)}</div>
              <div className="sub">全平台口径</div>
            </div>
            <div className="ops-panel ops-tile">
              <div className="lab">主力流量平台</div>
              <div className="val">{PN[byPlatform[0]?.p ?? ""] ?? "–"}</div>
              <div className="sub">
                {fmt(byPlatform[0]?.v ?? 0)}，占{" "}
                {pct(byPlatform[0]?.v ?? 0, allViews)}
              </div>
            </div>
          </div>

          <Section
            title="每期 × 平台播放矩阵"
            note="单元格为累计播放，细条为该期占比"
          >
            <Table variant="card" compact>
              <TableHeader>
                <TableRow>
                  <TableHead>期数</TableHead>
                  {PL.map((platform) => (
                    <TableHead align="right" key={platform}>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          justifyContent: "flex-end",
                        }}
                      >
                        <LegacyLogo platform={platform} size={15} />
                        {PN[platform]}
                      </span>
                    </TableHead>
                  ))}
                  <TableHead align="right">合计</TableHead>
                  <TableHead align="right">互动率</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {episodes.map((episode) => {
                  const maximum = Math.max(
                    ...PL.map(
                      (platform) =>
                        episodeMetric(episode, platform)?.views ?? 0,
                    ),
                    1,
                  );
                  return (
                    <TableRow key={episode.id}>
                      <TableCell>
                        <EpisodeChip
                          episode={episode}
                          onOpen={openEpisode}
                        />
                      </TableCell>
                      {PL.map((platform) => {
                        const metric = episodeMetric(episode, platform);
                        return (
                          <TableCell align="right" key={platform}>
                            {metric ? fmtN(metric.views) : "–"}
                            <span className="ops-cellbar">
                              <i
                                style={{
                                  width: metric
                                    ? `${(((metric.views ?? 0) / maximum) * 100).toFixed(0)}%`
                                    : 0,
                                }}
                              />
                            </span>
                          </TableCell>
                        );
                      })}
                      <TableCell align="right">
                        <b>{fmt(episode.views)}</b>
                      </TableCell>
                      <TableCell align="right">
                        {pct(episode.inter, episode.views, 1)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Section>

          {selected ? (() => {
            const detailRows = PL.map((platform) => ({
              p: platform,
              m: episodeMetric(selected, platform),
              t: selected.tasks.find((task) => task.platform === platform),
            })).filter(
              (row): row is typeof row & { m: NonNullable<typeof row.m> } =>
                Boolean(row.m),
            );
            const maxViews = Math.max(
              ...detailRows.map((row) => row.m.views ?? 0),
              1,
            );
            const series: LegacyLinePoint[] = PL.map((platform) => ({
              platform,
              name: legacyPlatformName(platform),
              pts: data.samples
                .filter(
                  (sample) =>
                    sample.episode_id === selected.id &&
                    sample.platform === platform &&
                    sample.views != null,
                )
                .map(
                  (sample) =>
                    [
                      Date.parse(`${sample.ts}:00Z`),
                      sample.views as number,
                    ] as [number, number],
                ),
            }))
              .filter((item) => item.pts.length)
              .sort(
                (a, b) =>
                  b.pts[b.pts.length - 1]![1] - a.pts[a.pts.length - 1]![1],
              );

            return (
              <>
                <Section
                  title={`${selected.nick} · 各平台明细`}
                  note={
                    episodes.length > 8 ? (
                      <select
                        className="ops-form-select"
                        style={{ width: 220, minHeight: 32, padding: "4px 28px 4px 10px", fontSize: 12.5 }}
                        aria-label="选择期数"
                        value={selected.id}
                        onChange={(e) => setPickId(e.target.value)}
                      >
                        {episodes.map((ep) => (
                          <option key={ep.id} value={ep.id}>
                            {ep.episode ? `第 ${ep.episode} 期 · ` : ""}
                            {ep.nick}（{fmt(ep.views)}）
                          </option>
                        ))}
                      </select>
                    ) : episodes.length > 1 ? (
                      <FilterTabs
                        value={selected.id}
                        onChange={setPickId}
                        items={episodes.map((ep) => ({
                          id: ep.id,
                          label: ep.nick,
                        }))}
                      />
                    ) : undefined
                  }
                >
                  <Table variant="card">
                    <TableHeader>
                      <TableRow>
                        <TableHead>平台</TableHead>
                        <TableHead align="right">播放</TableHead>
                        <TableHead align="right">赞</TableHead>
                        <TableHead align="right">评论</TableHead>
                        <TableHead align="right">收藏</TableHead>
                        <TableHead align="right">转发</TableHead>
                        <TableHead align="right">互动率</TableHead>
                        <TableHead align="right">收藏率</TableHead>
                        <TableHead align="right" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...detailRows]
                        .sort(
                          (a, b) => (b.m.views ?? 0) - (a.m.views ?? 0),
                        )
                        .map((row) => {
                          const url = /^https?:\/\//.test(row.t?.url ?? "")
                            ? (row.t?.url ?? "")
                            : "";
                          return (
                            <TableRow key={row.p}>
                              <TableCell>
                                <span className="row" style={{ gap: 8 }}>
                                  <LegacyLogo platform={row.p} size={20} />
                                  <span className="font-medium">{PN[row.p]}</span>
                                </span>
                              </TableCell>
                              <TableCell align="right">
                                <b>{fmtN(row.m.views)}</b>
                                <span className="ops-cellbar">
                                  <i
                                    style={{
                                      width: `${(((row.m.views ?? 0) / maxViews) * 100).toFixed(0)}%`,
                                    }}
                                  />
                                </span>
                              </TableCell>
                              <TableCell align="right">{fmtN(row.m.likes)}</TableCell>
                              <TableCell align="right">
                                {fmtN(row.m.comments)}
                              </TableCell>
                              <TableCell align="right">
                                {fmtN(row.m.favorites)}
                              </TableCell>
                              <TableCell align="right">{fmtN(row.m.shares)}</TableCell>
                              <TableCell align="right">
                                {row.m.views
                                  ? pct(inter(row.m), row.m.views, 1)
                                  : "–"}
                              </TableCell>
                              <TableCell align="right">
                                {row.m.views && row.m.favorites != null
                                  ? pct(row.m.favorites, row.m.views, 1)
                                  : "–"}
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
                                ) : null}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                    </TableBody>
                  </Table>
                </Section>

                <Section
                  title={`${selected.nick} · 72 小时播放走势`}
                  note="每次采样一个点"
                >
                  <div className="ops-panel">
                    <LegacyLineChart series={series} />
                  </div>
                </Section>
              </>
            );
          })() : null}

          <Section title="粉丝统计" note="每天采一次">
            <FollowersTable
              platforms={PL}
              PN={PN}
              latest={latest}
              gainN={gainN}
            />
          </Section>
        </>
      )}

      {data.accountError ? (
        <p className="ops-field-hint" role="status">
          账号作品流量暂不可用：{data.accountError}
        </p>
      ) : null}
      {weeklyOpen ? (
        <Panel
          title="每周发布战报"
          description="汇总近 7 天全平台播放、互动与粉丝变化，支持复制或直推飞书。"
          onClose={() => setWeeklyOpen(false)}
        >
          <div style={{ display: "grid", gap: 12 }}>
            <pre className="ops-code-box">
              {weeklyLoading ? "正在生成周报…" : weeklyText || "暂无数据"}
            </pre>
            <div className="ui-form-footer">
              <Button
                size="sm"
                disabled={weeklyLoading || !weeklyText}
                onClick={() => {
                  void navigator.clipboard
                    .writeText(weeklyText)
                    .then(() => setNotice("周报已复制到剪贴板。"));
                }}
              >
                <CopyIcon size={14} /> 复制周报
              </Button>
              {!demo ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy || weeklyLoading || !weeklyText}
                  onClick={() => void pushWeeklyFeishu()}
                >
                  <PaperPlaneTiltIcon size={14} /> 推送飞书
                </Button>
              ) : null}
            </div>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
