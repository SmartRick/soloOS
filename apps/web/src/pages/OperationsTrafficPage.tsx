import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type LegacyPublishEpisode, type LegacyPublishTraffic } from "../api";
import { LegacyShadow } from "../components/LegacyShadow";
import { LegacyLogo } from "../components/LegacyLogo";
import {
  LegacyLineChart,
  type LegacyLinePoint,
} from "../components/LegacyLineChart";
import { coverUrl, fmt, when } from "../components/publish-format";
import { legacyPlatformName, LEGACY_PLATFORM_NAMES } from "../components/legacy-names";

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

function episodeMetric(
  episode: LegacyPublishEpisode,
  platform: string,
) {
  return episode.tasks.find((task) => task.platform === platform)?.m ?? null;
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="sec">
        <h2>{title}</h2>
        {note == null ? null : <span className="note">{note}</span>}
      </div>
      {children}
    </>
  );
}

function EpisodeChip({ episode }: { episode: LegacyPublishEpisode }) {
  return (
    <a
      href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
      title={episode.name}
    >
      <span className="epc">
        {episode.covers.length ? (
          <img src={coverUrl(episode)} alt="" />
        ) : (
          <i />
        )}
        <span>
          <b>{episode.nick}</b>
          <small>
            第 {episode.episode} 期 ·{" "}
            {when(episode.schedule || episode.createdAt).split(" ")[0]}
          </small>
        </span>
      </span>
    </a>
  );
}

function AccountTraffic({
  data,
  PN,
  latest,
  gainN,
  page,
  setPage,
  onFollowers,
  onAccountTraffic,
  onLogin,
  busy,
}: {
  data: LegacyPublishTraffic;
  PN: Record<string, string>;
  latest: (platform: string) => { day: string; total: number; n: number } | null;
  gainN: (platform: string, days: number) => number | null;
  page: number;
  setPage: (page: number) => void;
  onFollowers: () => void;
  onAccountTraffic: () => void;
  onLogin: (id: string) => void;
  busy: boolean;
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
  const lines = accounts
    .map((account) => ({
      platform: account.platform,
      name: account.name,
      pts: history
        .filter(
          (row) =>
            row.platform === account.id && row.views != null,
        )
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
      <div className="btns traffic-switch">
        <button
          type="button"
          className="btn pri"
          disabled={busy}
          onClick={onAccountTraffic}
        >
          采集账号流量
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={onFollowers}
        >
          采集粉丝
        </button>
      </div>
      <div className="grid g3">
        <div className="panel tile">
          <div className="lab">作品</div>
          <div className="val">{fmt(videos.length)}</div>
          <div className="dl" />
        </div>
        <div className="panel tile">
          <div className="lab">累计播放</div>
          <div className="val">{fmtN(total("views"))}</div>
          <div className="dl" />
        </div>
        <div className="panel tile">
          <div className="lab">累计点赞</div>
          <div className="val">{fmtN(total("likes"))}</div>
          <div className="dl" />
        </div>
      </div>

      <Section title="账号">
        <div className="panel">
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>账号</th>
                  <th className="n">作品</th>
                  <th>上次成功</th>
                  <th>采集结果</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {statuses.map((status) => (
                  <tr key={status.id}>
                    <td>
                      <LegacyLogo platform={platform(status.id)} />
                      {name(status.id)}
                    </td>
                    <td className="n">{fmt(status.count)}</td>
                    <td>{when(status.syncedAt) || "未采集"}</td>
                    <td role="status">
                      {status.error ||
                        (status.syncedAt ? "已采集" : "未采集")}
                    </td>
                    <td>
                      {traffic.direct &&
                      status.id.startsWith("bilibili@") ? (
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={() => onLogin(status.id)}
                        >
                          打开登录页
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      <Section title="作品">
        <div className="panel">
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>作品</th>
                  <th>账号</th>
                  <th>发布</th>
                  <th className="n">播放</th>
                  <th className="n">赞</th>
                  <th className="n">评论</th>
                  <th className="n">收藏</th>
                  <th className="n">转发</th>
                </tr>
              </thead>
              <tbody>
                {rows.length ? (
                  rows.map((video) => {
                    const url = /^https?:\/\//.test(video.url)
                      ? video.url
                      : "";
                    return (
                      <tr key={`${video.platform}-${video.id}`}>
                        <td>
                          {url ? (
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener"
                            >
                              {video.title}
                            </a>
                          ) : (
                            video.title
                          )}
                        </td>
                        <td>{name(video.platform)}</td>
                        <td>
                          {when(video.publishedAt).split(" ")[0] || "–"}
                        </td>
                        <td className="n">{fmtN(video.views)}</td>
                        <td className="n">{fmtN(video.likes)}</td>
                        <td className="n">{fmtN(video.comments)}</td>
                        <td className="n">{fmtN(video.favorites)}</td>
                        <td className="n">{fmtN(video.shares)}</td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={8}>还没有作品数据。</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      {pageCount > 1 ? (
        <div className="btns traffic-switch">
          <button
            type="button"
            className="btn"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            上一页
          </button>
          <span>
            {current + 1} / {pageCount}
          </span>
          <button
            type="button"
            className="btn"
            disabled={current === pageCount - 1}
            onClick={() => setPage(current + 1)}
          >
            下一页
          </button>
        </div>
      ) : null}

      {lines.length ? (
        <>
          <Section title="累计播放走势">
            <div className="panel">
              <LegacyLineChart series={lines} />
            </div>
          </Section>
        </>
      ) : null}

      <Section title="粉丝" note="每天采一次">
        <div className="panel">
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>平台</th>
                  <th className="n">现在</th>
                  <th className="n">今日</th>
                  <th className="n">近 7 天</th>
                  <th className="n">近 30 天</th>
                </tr>
              </thead>
              <tbody>
                {data.platforms.map((item) => {
                  const row = latest(item);
                  if (!row) return null;
                  return (
                    <tr key={item}>
                      <td>
                        <LegacyLogo platform={item} />
                        {PN[item]}
                      </td>
                      <td className="n">
                        <b>{fmt(row.total)}</b>
                      </td>
                      {[1, 7, 30].map((days) => {
                        const value = gainN(item, days);
                        return (
                          <td className="n" key={days}>
                            {value == null ? "–" : sgn(value)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </Section>
    </>
  );
}

export function OperationsTrafficPage() {
  const [data, setData] = useState<LegacyPublishTraffic | null>(null);
  const [error, setError] = useState("");
  const [pickId, setPickId] = useState<string | null>(null);
  const [source, setSource] = useState<"projects" | "account">("projects");
  const [accountPage, setAccountPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await api.publishLegacyTraffic());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runMetrics = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.publishCollectMetrics();
      await load();
      setNotice(
        `已采 ${result.collected} 个平台，播放 ${result.total}。\n${result.lines.join("\n")}`,
      );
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
      const result = await api.publishCollectAccountTraffic();
      await load();
      setNotice(
        result
          .map((item) =>
            item.error
              ? `${item.id}：${item.error}`
              : `${item.id}：${item.count ?? 0} 个作品`,
          )
          .join("\n") || "没有启用的可采集账号。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runAccountLogin = async (id: string) => {
    setError("");
    setNotice("");
    try {
      const result = await api.publishAccountLogin(id);
      setNotice(
        `已在专用 Chrome 打开 ${result.name} 的登录页，扫码后回这里点「采集账号流量」。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runFollowers = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.publishCollectFollowers();
      await load();
      setNotice(
        Object.entries(result)
          .map(([platform, value]) =>
            typeof value === "object" && value
              ? `${platform}：${(value as { total?: number }).total ?? "–"}`
              : `${platform}：${String(value)}`,
          )
          .join("\n") || "没有可采集的平台。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const PN = useMemo(() => {
    const names = { ...LEGACY_PLATFORM_NAMES };
    if (data?.siteOn && data.siteName) names.zsz = data.siteName;
    return names;
  }, [data?.siteName, data?.siteOn]);

  const F = useMemo(() => {
    const map: Record<string, Record<string, number>> = {};
    for (const row of data?.followers ?? []) {
      if (row.total == null) continue;
      (map[row.platform] ??= {})[row.day] = row.total;
    }
    return map;
  }, [data?.followers]);

  const latest = (platform: string) => {
    const days = Object.keys(F[platform] ?? {}).sort();
    return days.length
      ? {
          day: days[days.length - 1]!,
          total: F[platform]![days[days.length - 1]!]!,
          n: days.length,
        }
      : null;
  };

  const dayStr = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

  const gainN = (platform: string, days: number) => {
    const today = dayStr(new Date());
    const before = dayStr(new Date(Date.now() - days * 864e5));
    return F[platform]?.[today] != null && F[platform]?.[before] != null
      ? F[platform]![today]! - F[platform]![before]!
      : null;
  };

  if (error)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ height: "60vh" }}>
            出错了：{error}
          </div>
        </div>
      </LegacyShadow>
    );

  if (!data)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ height: "60vh" }}>
            加载中…
          </div>
        </div>
      </LegacyShadow>
    );

  const episodes = data.episodes.filter((episode) => episode.views > 1);
  const PL = data.platforms;
  const hasAccounts = Boolean(data.accountTraffic?.statuses.length);
  const showAccount =
    hasAccounts && (source === "account" || !episodes.length);
  const sources =
    hasAccounts && episodes.length ? (
      <div className="btns traffic-switch">
        <button
          type="button"
          className="btn"
          aria-pressed={source === "projects"}
          onClick={() => setSource("projects")}
        >
          发布工程
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={source === "account"}
          onClick={() => setSource("account")}
        >
          账号作品
        </button>
      </div>
    ) : null;

  if (showAccount)
    return (
      <LegacyShadow>
        <div className="page">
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
          {error ? <div className="error-box">{error}</div> : null}
          {sources}
          <AccountTraffic
            data={data}
            PN={PN}
            latest={latest}
            gainN={gainN}
            page={accountPage}
            setPage={setAccountPage}
            onFollowers={() => void runFollowers()}
            onAccountTraffic={() => void runAccountTraffic()}
            onLogin={(id) => void runAccountLogin(id)}
            busy={busy}
          />
        </div>
      </LegacyShadow>
    );

  if (!episodes.length)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ minHeight: 0, padding: "8px 0" }}>
            还没采到流量。
          </div>
          <button
            type="button"
            className="btn pri"
            disabled={busy}
            onClick={() => void runMetrics()}
          >
            现在采一次
          </button>
          {notice ? (
            <div className="empty" style={{ whiteSpace: "pre-line" }}>
              {notice}
            </div>
          ) : null}
          {error ? <div className="error-box">{error}</div> : null}
        </div>
      </LegacyShadow>
    );

  const allViews = episodes.reduce(
    (total, episode) => total + episode.views,
    0,
  );
  const allInter = episodes.reduce(
    (total, episode) => total + episode.inter,
    0,
  );
  const byPlatform = PL.map((platform) => ({
    p: platform,
    v: episodes.reduce(
      (total, episode) =>
        total + (episodeMetric(episode, platform)?.views ?? 0),
      0,
    ),
  })).sort((a, b) => b.v - a.v);
  const selected =
    episodes.find((episode) => episode.id === pickId) ?? episodes[0]!;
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
    name: legacyPlatformName(platform, data.siteName),
    pts: data.samples
      .filter(
        (sample) =>
          sample.episode_id === selected.id &&
          sample.platform === platform &&
          sample.views != null,
      )
      .map(
        (sample) =>
          [Date.parse(`${sample.ts}:00Z`), sample.views as number] as [
            number,
            number,
          ],
      ),
  }))
    .filter((item) => item.pts.length)
    .sort(
      (a, b) =>
        b.pts[b.pts.length - 1]![1] - a.pts[a.pts.length - 1]![1],
    );

  return (
    <LegacyShadow>
      <div className="page">
        {notice ? (
          <div
            className="empty"
            style={{ minHeight: 0, padding: "8px 0", whiteSpace: "pre-line" }}
          >
            {notice}
          </div>
        ) : null}
        {error ? <div className="error-box">{error}</div> : null}
        {sources}
        <div className="grid g4">
          <div className="panel tile">
            <div className="lab">累计播放</div>
            <div className="val">{fmt(allViews)}</div>
            <div className="dl">{episodes.length} 期合计</div>
          </div>
          <div className="panel tile">
            <div className="lab">累计互动</div>
            <div className="val">{fmt(allInter)}</div>
            <div className="dl">互动率 {pct(allInter, allViews, 1)}</div>
          </div>
          <div className="panel tile">
            <div className="lab">平均每期播放</div>
            <div className="val">{fmt(allViews / episodes.length)}</div>
            <div className="dl" />
          </div>
          <div className="panel tile">
            <div className="lab">播放最多的平台</div>
            <div className="val">{PN[byPlatform[0]?.p ?? ""] ?? "–"}</div>
            <div className="dl">
              {fmt(byPlatform[0]?.v ?? 0)}，占{" "}
              {pct(byPlatform[0]?.v ?? 0, allViews)}
            </div>
          </div>
        </div>

        <Section
          title="每期 × 平台"
          note="格子里是播放数，细条是这一期里的占比"
        >
          <div className="panel">
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>期</th>
                    {PL.map((platform) => (
                      <th className="n" key={platform}>
                        <LegacyLogo platform={platform} />
                        {PN[platform]}
                      </th>
                    ))}
                    <th className="n">合计</th>
                    <th className="n">互动率</th>
                  </tr>
                </thead>
                <tbody>
                  {episodes.map((episode) => {
                    const maximum = Math.max(
                      ...PL.map(
                        (platform) =>
                          episodeMetric(episode, platform)?.views ?? 0,
                      ),
                      1,
                    );
                    return (
                      <tr key={episode.id}>
                        <td>
                          <EpisodeChip episode={episode} />
                        </td>
                        {PL.map((platform) => {
                          const metric = episodeMetric(episode, platform);
                          return (
                            <td className="n" key={platform}>
                              {metric ? fmtN(metric.views) : "–"}
                              <span className="cellbar">
                                <i
                                  style={{
                                    width: metric
                                      ? `${(((metric.views ?? 0) / maximum) * 100).toFixed(0)}%`
                                      : 0,
                                  }}
                                />
                              </span>
                            </td>
                          );
                        })}
                        <td className="n">
                          <b>{fmt(episode.views)}</b>
                        </td>
                        <td className="n">
                          {pct(episode.inter, episode.views, 1)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </Section>

        <Section
          title={`${selected.nick} · 各平台明细`}
          note={
            episodes.length > 1
              ? episodes.map((episode) => (
                  <a
                    key={episode.id}
                    href="#/traffic"
                    onClick={(event) => {
                      event.preventDefault();
                      setPickId(episode.id);
                    }}
                    style={{
                      marginLeft: 12,
                      ...(episode.id === selected.id
                        ? {
                            color: "var(--accent)",
                            fontWeight: 600,
                          }
                        : {}),
                    }}
                    title={episode.name}
                  >
                    {episode.nick}
                  </a>
                ))
              : ""
          }
        >
          <div className="panel">
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>平台</th>
                    <th className="n">播放</th>
                    <th className="n">赞</th>
                    <th className="n">评论</th>
                    <th className="n">收藏</th>
                    <th className="n">转发</th>
                    <th className="n">互动率</th>
                    <th className="n">收藏率</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...detailRows]
                    .sort(
                      (a, b) => (b.m.views ?? 0) - (a.m.views ?? 0),
                    )
                    .map((row) => {
                      const url = /^https?:\/\//.test(row.t?.url ?? "")
                        ? row.t?.url ?? ""
                        : "";
                      return (
                        <tr key={row.p}>
                          <td>
                            <LegacyLogo platform={row.p} />
                            {PN[row.p]}
                          </td>
                          <td className="n">
                            <b>{fmtN(row.m.views)}</b>
                            <span className="cellbar">
                              <i
                                style={{
                                  width: `${((((row.m.views ?? 0) / maxViews) * 100).toFixed(0))}%`,
                                }}
                              />
                            </span>
                          </td>
                          <td className="n">{fmtN(row.m.likes)}</td>
                          <td className="n">{fmtN(row.m.comments)}</td>
                          <td className="n">{fmtN(row.m.favorites)}</td>
                          <td className="n">{fmtN(row.m.shares)}</td>
                          <td className="n">
                            {row.m.views
                              ? pct(inter(row.m), row.m.views, 1)
                              : "–"}
                          </td>
                          <td className="n">
                            {row.m.views && row.m.favorites != null
                              ? pct(row.m.favorites, row.m.views, 1)
                              : "–"}
                          </td>
                          <td className="n">
                            {url ? (
                              <a href={url} target="_blank" rel="noopener">
                                打开 ↗
                              </a>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </Section>

        <Section title={`${selected.nick} · 播放走势`} note="每次采样一个点">
          <div className="panel">
            <LegacyLineChart series={series} />
          </div>
        </Section>

        <Section title="粉丝" note="每天采一次">
          <div className="panel">
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>平台</th>
                    <th className="n">现在</th>
                    <th className="n">今日</th>
                    <th className="n">近 7 天</th>
                    <th className="n">近 30 天</th>
                    <th className="n">已记录</th>
                  </tr>
                </thead>
                <tbody>
                  {PL.map((platform) => {
                    const row = latest(platform);
                    if (!row) return null;
                    const gain = (days: number) => {
                      const value = gainN(platform, days);
                      return value == null ? (
                        <span style={{ color: "var(--t3)" }}>–</span>
                      ) : (
                        sgn(value)
                      );
                    };
                    return (
                      <tr key={platform}>
                        <td>
                          <LegacyLogo platform={platform} />
                          {PN[platform]}
                        </td>
                        <td className="n">
                          <b>{fmt(row.total)}</b>
                        </td>
                        <td className="n">{gain(1)}</td>
                        <td className="n">{gain(7)}</td>
                        <td className="n">{gain(30)}</td>
                        <td className="n">{row.n} 天</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </Section>

        <div className="btns" style={{ marginTop: 18 }}>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void runMetrics()}
          >
            现在采一次流量
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void runFollowers()}
          >
            现在采一次粉丝
          </button>
        </div>
        {data.accountError ? (
          <p className="note" role="status">
            账号流量暂不可用：{data.accountError}
          </p>
        ) : null}
      </div>
    </LegacyShadow>
  );
}
