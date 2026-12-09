import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router";
import {
  PaperPlaneTiltIcon,
  PlusIcon,
} from "@phosphor-icons/react";
import {
  api,
  type Health,
  type LegacyPublishBoard,
  type LegacyPublishEpisode,
} from "../api";
import {
  EChart,
  ECHART_TOOLTIP_BASE,
  escapeTooltipHtml,
  hexToRgba,
  platformColor,
  type EChartsCoreOption,
} from "../components/EChart";
import { LegacyLogo } from "../components/LegacyLogo";
import { OnboardingWizard } from "../components/OnboardingWizard";
import { StatusChip } from "../components/PublishUi";
import { Button } from "../components/ui";
import { Notice } from "../components/WorkspaceUi";
import type { Page } from "../navigation";
import {
  FAN_WORD,
  buildBoard,
  cumPts,
  dayInter,
  daySum,
  daysBack,
  epAt,
  gain3P,
  gainN,
  gainOf,
  inter,
  lastDays,
  latest,
  metricOf,
  netOn,
  rateOf,
  sparkPoints,
  taskOf,
  type BoardModel,
} from "../components/board-model";

const fmt = (value: number | null | undefined): string =>
  value == null ? "–" : Math.round(value).toLocaleString("en-US");
const kfmt = (value: number | null | undefined): string =>
  value == null
    ? "–"
    : value >= 100000
      ? `${(value / 10000).toFixed(1)} 万`
      : fmt(value);
const sgn = (value: number): string =>
  `${value > 0 ? "+" : ""}${fmt(value)}`;
const pct = (a: number, b: number, digits = 0): string =>
  b ? `${((a / b) * 100).toFixed(digits)}%` : "–";

function GainPill({ label, value }: { label: string; value: number | null }) {
  if (value == null) return null;
  return (
    <span className="ops-pill">
      {label}
      <b className={value < 0 ? "neg" : ""}>{sgn(value)}</b>
    </span>
  );
}

function Dtag({
  gain,
  label = "3 天",
}: {
  gain: ReturnType<typeof gainOf>;
  label?: string;
}) {
  if (!gain) return <div className="ops-dl">还没采到播放</div>;
  if (gain.one)
    return (
      <div className="ops-dl">
        <i>首日</i>
        <span>刚开测</span>
      </div>
    );
  const value = gain.d;
  return (
    <div className="ops-dl">
      <i className={value > 0 ? "up" : value < 0 ? "dn" : ""}>
        {value > 0 ? "▲" : value < 0 ? "▼" : "·"} {fmt(Math.abs(value))}
      </i>
      <span>{label}净增</span>
    </div>
  );
}

function Numbers({
  model,
  episode,
}: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
}) {
  const live = episode.views > 1;
  const gv = gainOf(model, episode.id, (row) => daySum(model, row, "views"));
  const gi = gainOf(model, episode.id, dayInter.bind(null, model));
  const days = model.epDays(episode.id);
  const list = lastDays(model, days);
  const rate =
    list.length >= 2
      ? {
          d:
            (rateOf(model, days[list[list.length - 1]!]!) -
              rateOf(model, days[list[0]!]!)) *
            100,
        }
      : null;
  return (
    <div className="ops-hero-nums">
      <div>
        <div className="lab">全平台播放</div>
        <div className="val">{live ? fmt(episode.views) : "–"}</div>
        <Dtag gain={live ? gv : null} />
      </div>
      <div>
        <div className="lab" title="赞 + 评 + 藏 + 转">
          互动
        </div>
        <div className="val">{live ? fmt(episode.inter) : "–"}</div>
        <Dtag gain={live ? gi : null} />
      </div>
      <div>
        <div className="lab">互动率</div>
        <div className="val">
          {live ? pct(episode.inter, episode.views, 1) : "–"}
        </div>
        {live && rate ? (
          <div className="ops-dl">
            <i className={rate.d > 0 ? "up" : rate.d < 0 ? "dn" : ""}>
              {rate.d > 0 ? "▲" : rate.d < 0 ? "▼" : "·"}{" "}
              {Math.abs(rate.d).toFixed(1)}pt
            </i>
            <span>3 天</span>
          </div>
        ) : live ? (
          <div className="ops-dl">还没有对比基准</div>
        ) : null}
      </div>
    </div>
  );
}

function CompBar({
  model,
  episode,
}: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
}) {
  const days = model.epDays(episode.id);
  const list = Object.keys(days).sort();
  if (!list.length) return null;
  const row = days[list[list.length - 1]!]!;
  const total = daySum(model, row, "views");
  const segments = model.PL.map((platform) => ({
    p: platform,
    v: row[platform]?.views ?? 0,
  }))
    .filter((segment) => segment.v > 0)
    .sort((a, b) => b.v - a.v);
  if (!segments.length) return null;
  const gains = segments
    .map((segment) => ({
      p: segment.p,
      d: gain3P(model, episode.id, segment.p),
    }))
    .filter(
      (segment): segment is { p: string; d: number } =>
        segment.d != null && segment.d > 0,
    )
    .sort((a, b) => b.d - a.d);
  const lead = gains.length
    ? `${model.PN[gains[0]!.p]} ↑${fmt(gains[0]!.d)}`
    : list.length < 2
      ? "待对比"
      : "暂无增长";
  const tip = segments
    .map(
      (segment) =>
        `${model.PN[segment.p]} ${fmt(segment.v)}（${pct(segment.v, total, 1)}）`,
    )
    .join("\n");
  const first = segments[0]!;
  return (
    <div className="ops-vis-c" data-tip={tip}>
      <div className="ops-cb">
        {segments.map((segment) => (
          <i
            key={segment.p}
            style={{
              flex: `${segment.v} 1 0`,
              background: `var(--p-${segment.p})`,
            }}
          />
        ))}
      </div>
      <div className="ops-cl-inline">
        <i className="dot" style={{ background: `var(--p-${first.p})` }} />
        <span>
          {model.PN[first.p]} <b>{pct(first.v, total, 0)}</b>
        </span>
        {segments.length > 1 ? <span>+{segments.length - 1}</span> : null}
        <span>·</span>
        <span>{lead}</span>
      </div>
    </div>
  );
}

function Bars({
  model,
  episode,
}: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
}) {
  const days = model.epDays(episode.id);
  const list = daysBack(3);
  const rows = useMemo(
    () =>
      list.map((day) => ({
        d: day,
        row: days[day] ?? null,
        v: days[day] ? daySum(model, days[day]!, "views") : null,
      })),
    [days, list, model],
  );

  const activePlatforms = useMemo(
    () =>
      model.PL.filter((platform) =>
        rows.some((r) => (r.row?.[platform]?.views ?? 0) > 0),
      ),
    [model.PL, rows],
  );

  const option = useMemo<EChartsCoreOption>(() => {
    const labels = rows.map((r) => r.d.slice(5));
    return {
      animationDuration: 340,
      animationEasing: "cubicOut",
      grid: { left: 4, right: 4, top: 6, bottom: 2, containLabel: false },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: "rgba(15,23,42,0.04)" } },
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [];
          const idx = (items[0] as { dataIndex?: number } | undefined)?.dataIndex ?? 0;
          const r = rows[idx];
          if (!r) return "";
          if (r.v == null) {
            const before = Date.parse(r.d + "T23:59:59+08:00") < epAt(episode);
            return `<div style="font-weight:600">${escapeTooltipHtml(r.d.slice(5))}</div><div style="color:#86868b">${before ? "发布前" : "缺数据"}</div>`;
          }
          const lines = activePlatforms
            .map((p) => ({ p, v: r.row?.[p]?.views ?? 0 }))
            .filter((s) => s.v > 0)
            .sort((a, b) => b.v - a.v)
            .map(
              (s) =>
                `<div style="display:flex;justify-content:space-between;gap:12px;line-height:1.55"><span style="display:inline-flex;align-items:center;gap:5px;color:#52525b"><i style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${platformColor(s.p)}"></i>${escapeTooltipHtml(model.PN[s.p] ?? s.p)}</span><b>${fmt(s.v)}</b></div>`,
            )
            .join("");
          return `<div style="font-weight:600;margin-bottom:3px">${escapeTooltipHtml(r.d.slice(5))} · 合计 ${fmt(r.v)}</div>${lines}`;
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        show: false,
      },
      yAxis: {
        type: "value",
        min: 0,
        show: false,
      },
      series: activePlatforms.map((platform) => ({
        name: model.PN[platform] ?? platform,
        type: "bar",
        stack: "views",
        barMaxWidth: 32,
        barCategoryGap: "32%",
        itemStyle: {
          color: platformColor(platform),
        },
        data: rows.map((r) => {
          const val = r.row?.[platform]?.views ?? 0;
          const isTop =
            val > 0 &&
            activePlatforms
              .slice(activePlatforms.indexOf(platform) + 1)
              .every((p2) => (r.row?.[p2]?.views ?? 0) === 0);
          return isTop
            ? { value: val, itemStyle: { borderRadius: [4, 4, 0, 0] } }
            : val;
        }),
      })),
    };
  }, [activePlatforms, episode, model.PN, rows]);

  const hasAny = activePlatforms.length > 0;
  return (
    <div className="ops-vbox">
      {hasAny ? (
        <div className="ops-echart-mini">
          <EChart option={option} ariaLabel="近 3 天播放柱状图" />
        </div>
      ) : (
        <div className="ops-bars">
          {rows.map((row) => {
            const before =
              Date.parse(row.d + "T23:59:59+08:00") < epAt(episode);
            return (
              <div className="ops-bar-col" key={row.d}>
                <div className="ops-nov">{before ? "发布前" : "缺数据"}</div>
              </div>
            );
          })}
        </div>
      )}
      <div className="ops-blabs">
        {rows.map((row) => (
          <span key={row.d}>
            {row.d.slice(5)}
            <b>{row.v == null ? "–" : kfmt(row.v)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

function LineVisual({
  model,
  episode,
  prev,
}: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
  prev: LegacyPublishEpisode | null;
}) {
  const t0 = epAt(episode);
  const p0 = prev ? epAt(prev) : NaN;
  const pts = useMemo(
    () => (Number.isFinite(t0) ? cumPts(model, episode.id, t0) : []),
    [model, episode.id, t0],
  );
  const pv = useMemo(
    () => (prev && Number.isFinite(p0) ? cumPts(model, prev.id, p0) : []),
    [model, prev, p0],
  );
  const elapsed = Number.isFinite(t0)
    ? Math.max(1, (Date.now() - t0) / 3600e3)
    : 24;
  const maxH = Math.max(elapsed, 24);
  const maxV = Math.max(
    1,
    ...pts.map((point) => point.v),
    ...pv.map((point) => point.v),
  );

  const option = useMemo<EChartsCoreOption>(() => {
    const seriesList: Record<string, unknown>[] = [];
    if (pv.length >= 2) {
      seriesList.push({
        name: prev ? `上期（${prev.nick}）` : "上期",
        type: "line",
        smooth: 0.25,
        showSymbol: false,
        lineStyle: { width: 1.4, color: "#9ca3af", type: "dashed" },
        itemStyle: { color: "#9ca3af" },
        data: pv.filter((p) => p.h <= maxH * 1.02).map((p) => [p.h, p.v]),
      });
    }
    seriesList.push({
      name: `本期（${episode.nick}）`,
      type: "line",
      smooth: 0.28,
      showSymbol: false,
      symbol: "circle",
      symbolSize: 5,
      lineStyle: { width: 2.1, color: "#0071e3" },
      itemStyle: { color: "#0071e3", borderColor: "#fff", borderWidth: 1.5 },
      areaStyle: {
        color: {
          type: "linear",
          x: 0,
          y: 0,
          x2: 0,
          y2: 1,
          colorStops: [
            { offset: 0, color: "rgba(0, 113, 227, 0.16)" },
            { offset: 1, color: "rgba(0, 113, 227, 0.01)" },
          ],
        },
      },
      data: pts.map((p) => [p.h, p.v]),
    });
    return {
      animationDuration: 360,
      grid: { left: 2, right: 4, top: 6, bottom: 2, containLabel: false },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "axis",
        axisPointer: {
          type: "line",
          lineStyle: { color: "rgba(0,113,227,0.28)", type: "dashed" },
        },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          if (!list.length) return "";
          const h = (list[0] as { value?: [number, number] }).value?.[0] ?? 0;
          const rowsHtml = list
            .map((entry) => {
              const item = entry as {
                color?: string;
                seriesName?: string;
                value?: [number, number];
              };
              return `<div style="display:flex;justify-content:space-between;gap:12px;line-height:1.55"><span style="display:inline-flex;align-items:center;gap:5px;color:#52525b"><i style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${escapeTooltipHtml(item.color ?? "#0071e3")}"></i>${escapeTooltipHtml(item.seriesName ?? "")}</span><b>${fmt(item.value?.[1])}</b></div>`;
            })
            .join("");
          return `<div style="font-weight:600;margin-bottom:3px">发布后 +${h.toFixed(h < 10 ? 1 : 0)}h</div>${rowsHtml}`;
        },
      },
      xAxis: {
        type: "value",
        min: 0,
        max: maxH,
        show: false,
      },
      yAxis: {
        type: "value",
        min: 0,
        max: maxV * 1.06,
        show: false,
      },
      series: seriesList,
    };
  }, [episode.nick, maxH, maxV, prev, pts, pv]);

  if (!Number.isFinite(t0))
    return (
      <div className="ops-vbox">
        <div className="ops-lnone">发布后生成曲线</div>
      </div>
    );
  if (pts.length < 2)
    return (
      <div className="ops-vbox">
        <div className="ops-lnone">
          {pts.length ? `已采 ${pts.length} 点，待续采画线` : "暂无 72h 采样"}
        </div>
      </div>
    );
  return (
    <div className="ops-vbox">
      <div className="ops-echart-mini">
        <EChart option={option} ariaLabel="72 小时累计播放曲线" />
      </div>
      <div className="ops-blabs">
        <span>
          起始<b>{kfmt(pts[0]!.v)}</b>
        </span>
        <span>
          {Math.round(maxH)}h<b>{kfmt(maxV)}</b>
        </span>
        <span>
          当前<b>{kfmt(pts[pts.length - 1]!.v)}</b>
        </span>
      </div>
    </div>
  );
}

function Compare({
  model,
  episode,
  prev,
}: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
  prev: LegacyPublishEpisode | null;
}) {
  if (!prev) return null;
  const t0 = epAt(episode);
  const p0 = epAt(prev);
  const elapsed = Number.isFinite(t0) ? (Date.now() - t0) / 3600e3 : null;
  let base = prev.views;
  let label = "上期目前";
  if (elapsed != null && Number.isFinite(p0)) {
    const points = cumPts(model, prev.id, p0);
    let same: number | null = null;
    for (const point of points) if (point.h <= elapsed) same = point.v;
    if (same != null) {
      base = same;
      label = "上期同时段";
    }
  }
  return (
    <div className="ops-cmp" title={`${prev.name} · ${label} ${fmt(base)} 播放`}>
      {label} <b>{fmt(base)}</b>
      {episode.views > 1 ? (
        <>
          {" "}
          · 本期 <b>{pct(episode.views, base)}</b>
        </>
      ) : (
        " · 本期发出后在这里对比"
      )}
    </div>
  );
}

function PlatformTask({
  model,
  task,
}: {
  model: BoardModel;
  task: NonNullable<ReturnType<typeof taskOf>>;
}) {
  const url = /^https?:\/\//.test(task.url || "") ? task.url : "";
  const on = task.state === "published";
  const stateClass = on
    ? "on"
    : ["awaiting_user", "filled"].includes(task.state)
      ? "todo"
      : ["failed", "not_logged_in"].includes(task.state)
        ? "bad"
        : "";
  const content = (
    <>
      <LegacyLogo platform={task.platform} dark size={17} />
      <b>{model.PN[task.platform]}</b>
      <span>
        {on
          ? task.m
            ? kfmt(task.m.views)
            : "已发布"
          : task.stateCn}
      </span>
    </>
  );
  const tip = `${model.PN[task.platform]}  ${task.stateCn}${task.detail ? "\n" + task.detail : ""}`;
  return url ? (
    <a
      className={`ops-pl ${stateClass}`}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      data-tip={tip}
    >
      {content}
    </a>
  ) : (
    <div className={`ops-pl ${stateClass}`} data-tip={tip}>
      {content}
    </div>
  );
}

function Hero({
  model,
  episode,
  prev,
  now,
  onSelect,
  onOpenEpisode,
  heroRef,
  tabsRef,
}: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
  prev: LegacyPublishEpisode | null;
  now: number;
  onSelect: (id: string) => void;
  onOpenEpisode: (id: string) => void;
  heroRef: React.RefObject<HTMLDivElement | null>;
  tabsRef: React.RefObject<HTMLDivElement | null>;
}) {
  const coverRef = useRef<HTMLAnchorElement>(null);
  const at = epAt(episode);
  const published = episode.tasks.filter((t) => t.state === "published").length;
  const scheduled = episode.tasks.filter((t) => t.state === "scheduled").length;
  const todo = episode.tasks.filter((t) =>
    ["awaiting_user", "filled"].includes(t.state),
  ).length;
  const bad = episode.tasks.filter((t) =>
    ["failed", "not_logged_in"].includes(t.state),
  ).length;
  const planned = episode.tasks.filter((t) => t.state === "planned").length;
  const activeCount = episode.tasks.filter((t) => t.state !== "skipped").length;
  const status = bad
    ? `${bad} 个平台异常`
    : todo
      ? `${todo} 个平台等你点发布`
      : planned === activeCount && planned > 0
        ? `${planned} 个平台，还没开跑`
        : planned
          ? `${planned} 个平台还没开跑`
          : scheduled
            ? `${published} 已发布 · ${scheduled} 定时`
            : "全部已发布";
  const eyebrow =
    planned && !published && !scheduled
      ? "分发计划"
      : bad || todo
        ? "发布中"
        : at && at > now
          ? "即将发布"
          : at && now - at < 48 * 3600e3
            ? "刚发布"
            : "最新发布";
  const [title, subtitle] = episode.name
    .split(/[｜|]/)
    .map((part) => part.trim());
  const coverKey = episode.covers.includes("3x4")
    ? "3x4"
    : (episode.covers[0] ?? "");
  const cover = `/api/publish/episodes/${encodeURIComponent(episode.id)}/cover?k=${encodeURIComponent(coverKey)}${episode.coverVer ? `&v=${encodeURIComponent(episode.coverVer)}` : ""}`;
  const countdown = (() => {
    if (!episode.schedule) return "";
    const target = new Date(episode.schedule).getTime();
    if (!Number.isFinite(target)) return "";
    const seconds = Math.round((target - now) / 1000);
    const date = new Date(target);
    const label = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    if (seconds > 0)
      return seconds > 86400
        ? `定时 ${label}，还有 ${Math.floor(seconds / 86400)} 天 ${Math.floor((seconds % 86400) / 3600)} 小时`
        : `定时 ${label}，还有 ${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    return -seconds < 3600
      ? `${label} 发布，已发 ${Math.floor(-seconds / 60)} 分钟`
      : -seconds < 172800
        ? `${label} 发布，已发 ${Math.floor(-seconds / 3600)} 小时`
        : `${label} 发布，已发 ${Math.floor(-seconds / 86400)} 天`;
  })();

  const handleMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const cv = coverRef.current;
    if (!cv) return;
    const rect = event.currentTarget.getBoundingClientRect();
    cv.style.setProperty(
      "--hy",
      `${(((event.clientX - rect.left) / rect.width - 0.5) * 18).toFixed(2)}deg`,
    );
    cv.style.setProperty(
      "--hx",
      `${((0.5 - (event.clientY - rect.top) / rect.height) * 12).toFixed(2)}deg`,
    );
  };
  const handleLeave = () => {
    const cv = coverRef.current;
    if (!cv) return;
    cv.style.setProperty("--hy", "0deg");
    cv.style.setProperty("--hx", "0deg");
  };

  return (
    <div
      className="ops-panel ops-hero"
      ref={heroRef}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
    >
      {episode.covers.length ? (
        <>
          <div
            className="ops-hero-amb"
            style={{ backgroundImage: `url('${cover}')` }}
          />
          <div className="ops-hero-stage">
            <div className="ops-hero-float">
              <a
                ref={coverRef}
                className="ops-hero-cv"
                href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
                onClick={(event) => {
                  event.preventDefault();
                  onOpenEpisode(episode.id);
                }}
              >
                <i className="ops-hero-edge" />
                <img src={cover} alt={episode.name} />
                <i className="ops-hero-glare" />
                {episode.episode ? (
                  <span className="ops-hero-tag a">第 {episode.episode} 期</span>
                ) : null}
                <span className="ops-hero-tag b">
                  <i />
                  {published}/{activeCount || episode.tasks.length} 已发布
                </span>
              </a>
            </div>
          </div>
        </>
      ) : null}
      <div
        className={`ops-hero-inf${episode.covers.length ? "" : " no-cover"}`}
      >
        {model.slides.length > 1 ? (
          <div className="ops-ctabs" ref={tabsRef}>
            {model.slides.map((slide) => {
              const slideAt = epAt(slide);
              const date = Number.isFinite(slideAt) ? new Date(slideAt) : null;
              const delta = date
                ? Math.round(
                    (new Date(date).setHours(0, 0, 0, 0) -
                      new Date().setHours(0, 0, 0, 0)) /
                      864e5,
                  )
                : null;
              const day =
                delta == null
                  ? ""
                  : delta === 0
                    ? "今天"
                    : delta === 1
                      ? "明天"
                      : delta === -1
                        ? "昨天"
                        : `${date!.getMonth() + 1}/${date!.getDate()}`;
              const done = slide.tasks.every(
                (t) => t.state === "published" || t.state === "skipped",
              );
              const warn = slide.tasks.some((t) =>
                ["failed", "not_logged_in", "awaiting_user", "filled"].includes(
                  t.state,
                ),
              );
              const active = slide.id === episode.id;
              return (
                <button
                  type="button"
                  className={`ops-ct${active ? " on" : ""}`}
                  key={slide.id}
                  onClick={() => onSelect(slide.id)}
                  title={`${slide.nick}：${slide.name}`}
                >
                  <i className={done ? "ok" : warn ? "warn" : "wait"} />
                  {day}{" "}
                  {date
                    ? `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
                    : slide.nick}
                  {active ? <u /> : null}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="ops-eyebrow">{eyebrow}</div>
        <h2 title={episode.name}>
          <a
            href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
            onClick={(event) => {
              event.preventDefault();
              onOpenEpisode(episode.id);
            }}
          >
            {title}
          </a>
        </h2>
        {subtitle ? <div className="ops-hero-subt">{subtitle}</div> : null}
        <div className="ops-hero-when">
          {countdown ? <span>{countdown} ·</span> : null}
          <span className="stx">{status}</span>
        </div>
        <div className="ops-plats">
          {model.PL.map((platform) => taskOf(episode, platform))
            .filter((task): task is NonNullable<typeof task> => Boolean(task))
            .map((task) => (
              <PlatformTask key={task.platform} model={model} task={task} />
            ))}
        </div>
        <Numbers model={model} episode={episode} />
        <div className="ops-vis">
          <CompBar model={model} episode={episode} />
          <div className="ops-vt2">
            <Bars model={model} episode={episode} />
            <LineVisual model={model} episode={episode} prev={prev} />
          </div>
        </div>
        <Compare model={model} episode={episode} prev={prev} />
      </div>
    </div>
  );
}

function buildFansOption(
  model: BoardModel,
  days: string[],
  marks: Record<string, string>,
): EChartsCoreOption | null {
  const series = model.FANP.map((platform) => {
    const arr: Array<number | null> = [];
    let last: number | null = null;
    for (const day of days) {
      const value = model.F[platform]?.[day];
      if (value != null) last = value;
      arr.push(last);
    }
    return { p: platform, arr };
  }).filter((row) => row.arr.some((value) => value != null));
  if (!series.length) return null;

  const totals = days.map((_, index) =>
    series.reduce((total, row) => total + (row.arr[index] ?? 0), 0),
  );
  const labels = days.map((d) => d.slice(5));

  // Build release-day markLines with spacing guard so labels never overlap each other or end total
  const markLineData: Array<Record<string, unknown>> = [];
  const n = days.length;
  let lastLabelIdx = -999;
  days.forEach((day, idx) => {
    const mark = marks[day];
    if (!mark) return;
    const next = days[idx + 1] && marks[days[idx + 1]!];
    const prev = days[idx - 1] && marks[days[idx - 1]!];
    let text = next ? "" : prev ? `${prev} / ${mark}` : mark;
    // Require generous spacing between labels and reserve right edge for total badge
    if (text && (idx - lastLabelIdx < 10 || idx >= n - 5)) text = "";
    else if (text) {
      lastLabelIdx = idx;
      if (text.length > 8) text = `${text.slice(0, 7)}…`;
    }
    markLineData.push({
      xAxis: idx,
      lineStyle: {
        color: "rgba(0, 113, 227, 0.42)",
        type: "dashed",
        width: 1,
      },
      label: text
        ? {
            show: true,
            position: "end",
            distance: 5,
            align: idx < 4 ? "left" : "center",
            formatter: text,
            color: "#0071e3",
            fontSize: 10,
            fontWeight: 600,
          }
        : { show: false },
    });
  });

  const lastTotal = totals[n - 1] ?? 0;

  return {
    animationDuration: 420,
    animationEasing: "cubicOut",
    grid: {
      left: 44,
      right: 16,
      top: markLineData.length ? 28 : 14,
      bottom: 22,
      containLabel: false,
    },
    tooltip: {
      ...ECHART_TOOLTIP_BASE,
      trigger: "axis",
      axisPointer: {
        type: "line",
        lineStyle: { color: "rgba(15, 23, 42, 0.2)", type: "dashed" },
      },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [];
        const idx = (list[0] as { dataIndex?: number } | undefined)?.dataIndex ?? 0;
        const day = days[idx];
        if (!day) return "";
        const mark = marks[day];
        const total = totals[idx] ?? 0;
        const prevTotal = idx > 0 ? (totals[idx - 1] ?? total) : total;
        const totalDelta = total - prevTotal;
        const badge = mark
          ? `<span style="margin-left:6px;padding:1px 6px;border-radius:999px;background:#e6f0fc;color:#0071e3;font-size:10px;font-weight:600">${escapeTooltipHtml(mark)} 发布</span>`
          : "";
        const rowsHtml = [...series]
          .sort((a, b) => (b.arr[idx] ?? 0) - (a.arr[idx] ?? 0))
          .map((row) => {
            const val = row.arr[idx] ?? 0;
            const prevVal = idx > 0 ? (row.arr[idx - 1] ?? val) : val;
            const delta = val - prevVal;
            const deltaHtml = delta
              ? `<span style="margin-left:4px;font-size:10.5px;color:${delta > 0 ? "#1f9d4c" : "#d70015"}">${sgn(delta)}</span>`
              : "";
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;line-height:1.6">
              <span style="display:inline-flex;align-items:center;gap:6px;color:#52525b">
                <i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${platformColor(row.p)}"></i>
                ${escapeTooltipHtml(model.PN[row.p] ?? row.p)}
              </span>
              <span><b style="color:#1d1d1f">${fmt(val)}</b>${deltaHtml}</span>
            </div>`;
          })
          .join("");
        const totalDeltaHtml = totalDelta
          ? `<span style="margin-left:4px;font-size:10.5px;color:${totalDelta > 0 ? "#1f9d4c" : "#d70015"}">${sgn(totalDelta)}</span>`
          : "";
        return `<div style="font-weight:600;margin-bottom:4px;display:flex;align-items:center">${escapeTooltipHtml(day.slice(5))}${badge}</div>
          ${rowsHtml}
          <div style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(15,23,42,0.08);display:flex;justify-content:space-between;font-weight:600">
            <span>合计</span>
            <span>${fmt(total)}${totalDeltaHtml}</span>
          </div>`;
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: labels,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: "#86868b",
        fontSize: 10.5,
        interval: (index: number) =>
          (index % 5 === 0 && n - 1 - index > 3) || index === n - 1,
      },
    },
    yAxis: {
      type: "value",
      min: 0,
      splitNumber: 2,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: "rgba(15, 23, 42, 0.065)", type: "dashed" } },
      axisLabel: {
        color: "#86868b",
        fontSize: 10.5,
        formatter: (value: number) => kfmt(value),
      },
    },
    series: [
      ...series.map((row) => {
        const color = platformColor(row.p);
        return {
          name: model.PN[row.p] ?? row.p,
          type: "line",
          stack: "fans",
          smooth: 0.2,
          showSymbol: false,
          lineStyle: { width: 0.6, color: hexToRgba(color, 0.6) },
          itemStyle: { color },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: hexToRgba(color, 0.72) },
                { offset: 1, color: hexToRgba(color, 0.24) },
              ],
            },
          },
          data: row.arr.map((v) => v ?? 0),
        };
      }),
      {
        name: "合计",
        type: "line",
        smooth: 0.2,
        symbol: "circle",
        symbolSize: (_val: number, params: { dataIndex: number }) =>
          params.dataIndex === n - 1 ? 7 : 0,
        z: 6,
        lineStyle: { width: 1.8, color: "rgba(29, 29, 31, 0.58)" },
        itemStyle: {
          color: "#0071e3",
          borderColor: "#ffffff",
          borderWidth: 2,
        },
        markLine: markLineData.length
          ? {
              silent: true,
              symbol: ["none", "none"],
              animation: false,
              data: markLineData,
            }
          : undefined,
        data: totals.map((val, idx) =>
          idx === n - 1
            ? {
                value: val,
                label: {
                  show: true,
                  position: "left",
                  distance: 6,
                  formatter: kfmt(lastTotal),
                  color: "#1d1d1f",
                  fontSize: 11,
                  fontWeight: 700,
                  backgroundColor: "rgba(255,255,255,0.85)",
                  padding: [1, 5],
                  borderRadius: 4,
                },
              }
            : val,
        ),
      },
    ],
  };
}

function FansPanel({
  model,
  demo,
  busy,
  onCollectFollowers,
}: {
  model: BoardModel;
  demo?: boolean;
  busy: boolean;
  onCollectFollowers: () => void;
}) {
  const hasFans = model.fanRows.some((r) => r.raw != null);
  const chartOption = useMemo(
    () => (hasFans ? buildFansOption(model, daysBack(30), model.marks) : null),
    [model, hasFans],
  );

  const compSegments = model.fanRows
    .filter((row) => (row.raw ?? 0) > 0)
    .map((row) => (
      <i
        key={row.p}
        style={{
          flex: `${row.raw} 1 0`,
          background: `var(--p-${row.p})`,
        }}
        data-tip={`${model.PN[row.p]} ${fmt(row.raw)} · 占 ${model.fSum ? (((row.raw ?? 0) / model.fSum) * 100).toFixed(1) : 0}%`}
      />
    ));
  const g1 = model.g1.length ? model.g1.reduce((a, b) => a + b, 0) : null;
  const g7 = model.g7.length ? model.g7.reduce((a, b) => a + b, 0) : null;
  const g30 = model.g30.length ? model.g30.reduce((a, b) => a + b, 0) : null;

  return (
    <div className="ops-panel">
      <div className="ops-panel-head">
        <h3>粉丝总览</h3>
        <span className="ops-panel-note">{model.FANP.length} 个启用平台</span>
      </div>
      <div className="ops-fans-head">
        <div className="ops-fans-total">{hasFans ? fmt(model.fansTotal) : "–"}</div>
        <div className="ops-fans-gains">
          <GainPill label="今日" value={g1} />
          <GainPill label="7 天" value={g7} />
          <GainPill label="30 天" value={g30} />
        </div>
      </div>
      <div className="ops-comp-bar">
        {compSegments.length ? compSegments : <i style={{ flex: 1, background: "transparent" }} />}
      </div>
      <div className="ops-comp-legend">
        {model.fanRows.map((row) => (
          <span className={row.raw == null ? "zero" : ""} key={row.p}>
            <i style={{ background: `var(--p-${row.p})` }} />
            {model.PN[row.p]}
            <b>{row.raw == null ? "–" : kfmt(row.raw)}</b>
            {row.raw != null && model.fSum ? (
              <small>{((row.raw / model.fSum) * 100).toFixed(0)}%</small>
            ) : null}
          </span>
        ))}
      </div>
      <div className="ops-fans-sub">
        <span>近 30 天走势（各平台堆叠）</span>
      </div>
      {hasFans && chartOption ? (
        <div className="ops-fans-chart">
          <EChart option={chartOption} ariaLabel="近 30 天粉丝堆叠走势图" />
        </div>
      ) : (
        <div className="ops-inline-empty">
          <span>还没有粉丝记录</span>
          {!demo ? (
            <Button size="sm" disabled={busy} onClick={onCollectFollowers}>
              {busy ? "采集中…" : "立即采集粉丝"}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function buildInsights(
  model: BoardModel,
): Array<{ tone: "good" | "info"; tag: string; node: ReactNode }> {
  const out: Array<{ tone: "good" | "info"; tag: string; node: ReactNode }> = [];
  const pn = (p: string) => model.PN[p] ?? p;

  const g7 = model.FANP.map((platform) => ({
    p: platform,
    v: gainN(model.F, platform, 7),
  }))
    .filter((row): row is { p: string; v: number } => row.v != null)
    .sort((a, b) => b.v - a.v);
  if (g7.length) {
    const total = g7.reduce((sum, row) => sum + row.v, 0);
    out.push({
      tone: "good",
      tag: "涨粉",
      node: (
        <>
          近 7 天涨粉最多的是{" "}
          <b>
            {pn(g7[0]!.p)} {sgn(g7[0]!.v)}
          </b>
          {g7.length > 1 ? (
            <>
              ，占 {g7.length} 平台合计 {sgn(total)} 的{" "}
              <b>{pct(g7[0]!.v, total)}</b>
            </>
          ) : null}
          。
        </>
      ),
    });
  }

  if (model.ref?.schedule) {
    const day0 = model.ref.schedule.slice(0, 10);
    const platforms = model.FANP.filter(
      (platform) => netOn(model.F, platform, day0) != null,
    );
    const base: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const day = new Date(new Date(day0 + "T12:00").getTime() - i * 864e5);
      const dayText = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
      const values = platforms
        .map((platform) => netOn(model.F, platform, dayText))
        .filter((value): value is number => value != null);
      if (values.length === platforms.length && platforms.length)
        base.push(values.reduce((a, b) => a + b, 0));
    }
    const on = platforms.reduce(
      (sum, platform) => sum + (netOn(model.F, platform, day0) ?? 0),
      0,
    );
    const avg = base.length
      ? base.reduce((a, b) => a + b, 0) / base.length
      : 0;
    if (platforms.length && avg > 0) {
      out.push({
        tone: "good",
        tag: "发布日",
        node: (
          <>
            「{model.ref.nick}」发布当天合计涨粉 <b>{fmt(on)}</b>，
            {on >= avg ? (
              <>
                是此前 7 天日均（{fmt(avg)}）的{" "}
                <b>{(on / avg).toFixed(1)} 倍</b>
              </>
            ) : (
              <>
                比此前 7 天日均（{fmt(avg)}）
                <b>少 {((1 - on / avg) * 100).toFixed(0)}%</b>
              </>
            )}
            。
          </>
        ),
      });
    }
  }

  if (model.ref) {
    const rows = model.PL.map((platform) => ({
      p: platform,
      m: metricOf(model.ref, platform),
    }))
      .filter(
        (
          row,
        ): row is {
          p: string;
          m: NonNullable<ReturnType<typeof metricOf>>;
        } => Boolean(row.m && (row.m.views ?? 0) >= 200),
      )
      .map((row) => ({
        ...row,
        r: inter(row.m) / (row.m.views ?? 1),
        f: (row.m.favorites ?? 0) / (row.m.views ?? 1),
      }));
    const top = [...rows].sort((a, b) => (b.m.views ?? 0) - (a.m.views ?? 0))[0];
    if (top && model.ref.views) {
      out.push({
        tone: "info",
        tag: "播放",
        node: (
          <>
            「{model.ref.nick}」<b>{pct(top.m.views ?? 0, model.ref.views)}</b>{" "}
            的播放来自 <b>{pn(top.p)}</b>（{fmt(top.m.views)} /{" "}
            {fmt(model.ref.views)}）。
          </>
        ),
      });
    }
    const byRate = [...rows].sort((a, b) => b.r - a.r);
    if (byRate.length >= 2) {
      const first = byRate[0]!;
      const last = byRate[byRate.length - 1]!;
      out.push({
        tone: "info",
        tag: "互动",
        node: (
          <>
            互动率最高的是{" "}
            <b>
              {pn(first.p)} {(first.r * 100).toFixed(1)}%
            </b>
            ，最低的是 {pn(last.p)} {(last.r * 100).toFixed(1)}%，相差{" "}
            <b>{(first.r / Math.max(last.r, 0.0001)).toFixed(1)} 倍</b>。
          </>
        ),
      });
    }
    const byFav = rows
      .filter((row) => row.m.favorites != null)
      .sort((a, b) => b.f - a.f)[0];
    if (byFav && byFav.f > 0) {
      out.push({
        tone: "info",
        tag: "收藏",
        node: (
          <>
            <b>{pn(byFav.p)}</b> 每 100 次播放有{" "}
            <b>{(byFav.f * 100).toFixed(1)}</b> 个收藏，干货留存最高。
          </>
        ),
      });
    }
  }
  return out.slice(0, 6);
}

function InsightsPanel({
  model,
  onNavigate,
}: {
  model: BoardModel;
  onNavigate: (page: Page) => void;
}) {
  const rows = useMemo(() => buildInsights(model), [model]);
  return (
    <div className="ops-panel">
      <div className="ops-panel-head">
        <h3>数据结论</h3>
        <span className="ops-panel-note">自动计算</span>
      </div>
      {rows.length ? (
        <div className="ops-ins-list">
          {rows.map((row, index) => (
            <div className="ops-ins-row" key={index}>
              <em className={row.tone === "good" ? "good" : ""}>{row.tag}</em>
              <div>{row.node}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="ops-inline-empty">
          <span>采到 2 天以上的播放或粉丝数据后，这里会自动总结涨粉与互动结论。</span>
          <Button size="sm" onClick={() => onNavigate("traffic")}>
            查看流量与粉丝
          </Button>
        </div>
      )}
    </div>
  );
}

function Sparkline({
  model,
  platform,
}: {
  model: BoardModel;
  platform: string;
}) {
  const points = useMemo(
    () => sparkPoints(model.F, platform),
    [model.F, platform],
  );
  const color = platformColor(platform);
  const option = useMemo<EChartsCoreOption | null>(() => {
    if (points.length < 2) return null;
    const values = points.map((point) => point.value);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const padVal = high === low ? Math.max(1, high * 0.05) : (high - low) * 0.14;
    return {
      animationDuration: 300,
      grid: { left: 2, right: 2, top: 4, bottom: 2, containLabel: false },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "axis",
        padding: [4, 8],
        axisPointer: {
          type: "line",
          lineStyle: { color: hexToRgba(color, 0.35), width: 1 },
        },
        formatter: (params: unknown) => {
          const item = (Array.isArray(params) ? params[0] : params) as
            | { name?: string; value?: number }
            | undefined;
          if (!item) return "";
          return `<span style="font-size:11px;color:#6e6e73">${escapeTooltipHtml(item.name ?? "")}</span> <b style="margin-left:4px;font-size:11.5px;color:#1d1d1f">${fmt(item.value)}</b>`;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        show: false,
        data: points.map((p) => p.day.slice(5)),
      },
      yAxis: {
        type: "value",
        show: false,
        min: Math.max(0, low - padVal),
        max: high + padVal,
      },
      series: [
        {
          type: "line",
          smooth: 0.3,
          showSymbol: false,
          symbol: "circle",
          symbolSize: 4,
          lineStyle: { width: 2, color },
          itemStyle: { color, borderColor: "#fff", borderWidth: 1 },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: hexToRgba(color, 0.24) },
                { offset: 1, color: hexToRgba(color, 0) },
              ],
            },
          },
          data: values,
        },
      ],
    };
  }, [color, points]);

  if (!option) return null;
  return (
    <EChart
      option={option}
      ariaLabel={`${model.PN[platform] ?? platform} 粉丝趋势`}
    />
  );
}

function PlatformCard({
  model,
  platform,
}: {
  model: BoardModel;
  platform: string;
}) {
  const total = latest(model.F, platform);
  const dayGain = gainN(model.F, platform, 1);
  const weekGain = gainN(model.F, platform, 7);
  const currentTask = taskOf(model.pageCur, platform);
  const currentMetric = metricOf(model.pageCur, platform);
  const refEpisode = model.pagePrev ?? model.ref;
  const refMetric = metricOf(refEpisode, platform);
  const online = currentTask?.state === "published";
  return (
    <div
      className="ops-panel ops-pc"
      style={{ "--c": `var(--p-${platform})` } as CSSProperties}
    >
      <div className="ops-pc-nm">
        <LegacyLogo platform={platform} dark size={22} />
        <span>{model.PN[platform]}</span>
        <small>{FAN_WORD[platform] ?? "粉丝"}</small>
      </div>
      <div className="ops-pc-val">{kfmt(total)}</div>
      <div className="ops-pc-gl">
        <GainPill label="今日" value={dayGain} />
        <GainPill label="7 天" value={weekGain} />
        {dayGain == null && weekGain == null ? (
          <span className="ops-pill">{total == null ? "待采集" : "首日记录"}</span>
        ) : null}
      </div>
      <div className="ops-pc-sp">
        <Sparkline model={model} platform={platform} />
      </div>
      <div className="ops-pc-ft">
        <div>
          <span title={model.pageCur?.name ?? ""}>
            {model.pageCur?.nick ?? "本期"}
          </span>
          <b>
            {online && currentMetric
              ? kfmt(currentMetric.views)
              : currentTask
                ? currentTask.stateCn
                : "–"}
          </b>
        </div>
        <div>
          <span title={refEpisode?.name ?? ""}>
            {refEpisode ? refEpisode.nick : "上期"}
          </span>
          <b>{refMetric ? kfmt(refMetric.views) : "–"}</b>
        </div>
      </div>
    </div>
  );
}

export function OperationsBoardPage({
  health: appHealth,
  onNavigate,
}: {
  health: Health | null;
  onNavigate: (page: Page) => void;
}) {
  const navigate = useNavigate();
  const [data, setData] = useState<LegacyPublishBoard | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [slideId, setSlideId] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const heroRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const pauseRef = useRef(0);

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await api.publishLegacyBoard());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const model = useMemo(
    () => (data ? buildBoard(data, slideId, pageId) : null),
    [data, slideId, pageId],
  );

  useEffect(() => {
    if (model?.cur?.id && model.cur.id !== pageId) {
      setPageId(model.cur.id);
    }
  }, [data]);

  useEffect(() => {
    if (!model || model.slides.length < 2) return;
    if (pauseRef.current < Date.now()) pauseRef.current = Date.now() + 9000;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      if (Date.now() < pauseRef.current) return;
      if (heroRef.current?.matches(":hover")) return;
      const current = model.slides.findIndex((ep) => ep.id === model.cur?.id);
      const next = model.slides[(current + 1) % model.slides.length];
      if (next) {
        pauseRef.current = Date.now() + 9000;
        setSlideId(next.id);
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [model]);

  useEffect(() => {
    const tabs = tabsRef.current;
    const active = tabs?.querySelector<HTMLElement>(".ops-ct.on");
    if (tabs && active) {
      tabs.scrollLeft = Math.max(0, active.offsetLeft - tabs.offsetLeft - 40);
    }
  }, [model?.cur?.id]);

  const runFollowers = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.publishCollectFollowers();
      await load();
      setNotice("粉丝数据采集完成。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openEpisode = (id: string) =>
    navigate(`/publishing?view=${encodeURIComponent(`#/ep/${id}`)}`);
  const openCreate = () => navigate("/publishing?new=1");

  if (error && !data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <h3>加载运营大屏失败</h3>
        <p>{error}</p>
        <Button onClick={() => void load()}>重试</Button>
      </div>
    );
  }

  if (!model || !data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <p>正在加载运营大屏…</p>
      </div>
    );
  }

  const completelyEmpty =
    data.episodes.length === 0 && data.followers.length === 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, gap: 10 }}>
      {error ? <Notice message={error} error onClose={() => setError("")} /> : null}
      {notice ? <Notice message={notice} onClose={() => setNotice("")} /> : null}
      {completelyEmpty ? (
        <OnboardingWizard
          data={data}
          appHealth={appHealth}
          onNavigate={onNavigate}
          onCreatePublish={openCreate}
          onReload={load}
          onNotify={(msg) => setNotice(msg)}
          onError={(msg) => setError(msg)}
        />
      ) : (
        <div className="ops-board">
          <div className="ops-board-r1">
            {model.cur ? (
              <Hero
                model={model}
                episode={model.cur}
                prev={model.prev}
                now={now}
                onSelect={(id) => {
                  setSlideId(id);
                  pauseRef.current = Date.now() + 30000;
                }}
                onOpenEpisode={openEpisode}
                heroRef={heroRef}
                tabsRef={tabsRef}
              />
            ) : (
              <div className="ops-panel ops-empty-hero" style={{ minHeight: 0 }}>
                <div className="ops-empty-icon">
                  <PaperPlaneTiltIcon size={28} weight="duotone" />
                </div>
                <h3>还没有登记的发布期数</h3>
                <p>从内容库一键转工程、在线填表新建，或扫描本地已有目录。</p>
                <div className="ops-empty-actions">
                  <Button variant="primary" size="sm" onClick={openCreate}>
                    <PlusIcon size={14} weight="bold" /> 新建发布
                  </Button>
                  <Button size="sm" onClick={() => onNavigate("publishing")}>
                    前往发布中心
                  </Button>
                </div>
              </div>
            )}
            <FansPanel
              model={model}
              demo={appHealth?.demo}
              busy={busy}
              onCollectFollowers={() => void runFollowers()}
            />
            <InsightsPanel model={model} onNavigate={onNavigate} />
          </div>
          <div
            className="ops-cards"
            style={{ "--n": Math.max(1, model.PL.length) } as CSSProperties}
          >
            {model.PL.map((platform) => (
              <PlatformCard key={platform} model={model} platform={platform} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
