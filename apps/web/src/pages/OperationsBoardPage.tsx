import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { api, type LegacyPublishBoard, type LegacyPublishEpisode } from "../api";
import { LegacyShadow } from "../components/LegacyShadow";
import { LegacyLogo } from "../components/LegacyLogo";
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
  niceMax,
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
const salesMoney = (value: number | null): string =>
  value == null
    ? "–"
    : `¥${value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
const salesTotal = (
  rows: LegacyPublishBoard["site"]["days"],
  key: "orders" | "revenue" | "refund",
): number | null =>
  rows.length &&
  rows.every(
    (row) => row[key] != null && Number.isFinite(row[key] as number),
  )
    ? rows.reduce((total, row) => total + Math.round((row[key] as number) * 100), 0) /
      100
    : null;

function GainPill({ label, value }: { label: string; value: number | null }) {
  if (value == null) return null;
  return (
    <span className="gpill">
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
  if (!gain) return <div className="dl mut">还没采到播放</div>;
  if (gain.one)
    return (
      <div className="dl">
        <i className="eq">首日</i>
        <span>刚开测</span>
      </div>
    );
  const value = gain.d;
  return (
    <div className="dl">
      <i className={value > 0 ? "up" : value < 0 ? "dn" : "eq"}>
        {value > 0 ? "▲" : value < 0 ? "▼" : "·"} {fmt(Math.abs(value))}
      </i>
      <span>{label}净增</span>
    </div>
  );
}

function Numbers({ model, episode }: { model: BoardModel; episode: LegacyPublishEpisode }) {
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
    <div className="nums">
      <div>
        <div className="lab">全平台播放</div>
        <div className="val">{live ? fmt(episode.views) : "–"}</div>
        {live ? <Dtag gain={gv} /> : <Dtag gain={null} />}
      </div>
      <div>
        <div className="lab" title="赞 + 评 + 藏 + 转">
          互动
        </div>
        <div className="val">{live ? fmt(episode.inter) : "–"}</div>
        {live ? <Dtag gain={gi} /> : <Dtag gain={null} />}
      </div>
      <div>
        <div className="lab">互动率</div>
        <div className="val">{live ? pct(episode.inter, episode.views, 1) : "–"}</div>
        {live && rate ? (
          <div className="dl">
            <i className={rate.d > 0 ? "up" : rate.d < 0 ? "dn" : "eq"}>
              {rate.d > 0 ? "▲" : rate.d < 0 ? "▼" : "·"}{" "}
              {Math.abs(rate.d).toFixed(1)}pt
            </i>
            <span>3 天</span>
          </div>
        ) : live ? (
          <div className="dl mut">还没有对比基准</div>
        ) : null}
      </div>
    </div>
  );
}

function CompBar({ model, episode }: { model: BoardModel; episode: LegacyPublishEpisode }) {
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
      : "暂无可比增长";
  const title = segments
    .map(
      (segment) =>
        `${model.PN[segment.p]} ${fmt(segment.v)}（${pct(segment.v, total, 1)}）`,
    )
    .join(" · ");
  return (
    <div className="vis-c" title={title}>
      <div className="cb">
        {segments.map((segment) => (
          <i
            key={segment.p}
            style={{
              flex: `${segment.v} 1 0`,
              background: `var(--p-${segment.p})`,
            }}
            title={`${model.PN[segment.p]} ${fmt(segment.v)}（${pct(segment.v, total, 1)}）`}
          />
        ))}
      </div>
      <div className="cl">
        {segments.slice(0, 1).map((segment) => (
          <span key={segment.p}>
            <i
              className="dot"
              style={{ background: `var(--p-${segment.p})` }}
            />
            {model.PN[segment.p]} <b>{pct(segment.v, total, 0)}</b>
          </span>
        ))}
        {segments.length > 1 ? (
          <span className="mut">+{segments.length - 1} 家</span>
        ) : null}
        <span className="sep" />
        <span className="lv">{lead}</span>
      </div>
    </div>
  );
}

function Bars({ model, episode }: { model: BoardModel; episode: LegacyPublishEpisode }) {
  const days = model.epDays(episode.id);
  const list = daysBack(3);
  const rows = list.map((day) => ({
    d: day,
    row: days[day] ?? null,
    v: days[day] ? daySum(model, days[day]!, "views") : null,
  }));
  const max = Math.max(1, ...rows.map((row) => row.v ?? 0));
  return (
    <div className="vbox" title="每天累计播放（按平台堆叠）">
      <div className="bars">
        {rows.map((row) => {
          if (row.v == null) {
            const before =
              Date.parse(row.d + "T23:59:59+08:00") < epAt(episode);
            return (
              <div className="bar" key={row.d}>
                <div className="nov">{before ? "发布前" : "缺数据"}</div>
              </div>
            );
          }
          const segments = model.PL.map((platform) => ({
            p: platform,
            v: row.row?.[platform]?.views ?? 0,
          })).filter((segment) => segment.v > 0);
          return (
            <div className="bar" key={row.d}>
              <div
                className="bt"
                style={{ height: `${Math.max(3, (row.v / max) * 100)}%` }}
              >
                {segments.map((segment) => (
                  <i
                    key={segment.p}
                    style={{
                      flex: `${segment.v} 1 0`,
                      background: `var(--p-${segment.p})`,
                    }}
                    title={`${model.PN[segment.p]} ${fmt(segment.v)}`}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="blabs">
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

function LineVisual({ model, episode, prev }: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
  prev: LegacyPublishEpisode | null;
}) {
  const t0 = epAt(episode);
  const p0 = prev ? epAt(prev) : NaN;
  if (!Number.isFinite(t0))
    return (
      <div className="vbox" title="发布后累计播放">
        <div className="lnone">发布后生成曲线</div>
      </div>
    );
  const pts = cumPts(model, episode.id, t0);
  const pv =
    prev && Number.isFinite(p0) ? cumPts(model, prev.id, p0) : [];
  if (pts.length < 4)
    return (
      <div className="vbox">
        <div className="lnone">
          {pts.length
            ? `已采 ${pts.length} 个点，攒够 4 个画线`
            : "还没有采样"}
        </div>
      </div>
    );
  const elapsed = Math.max(1, (Date.now() - t0) / 3600e3);
  const maxH = Math.max(elapsed, 24);
  const maxV = Math.max(1, ...pts.map((point) => point.v), ...pv.map((point) => point.v));
  const X = (hours: number) => Math.min(100, (hours / maxH) * 100);
  const Y = (value: number) => 100 - (value / maxV) * 96 - 2;
  const path = (points: Array<{ h: number; v: number }>) =>
    points
      .map(
        (point, index) =>
          `${index ? "L" : "M"}${X(point.h).toFixed(2)} ${Y(point.v).toFixed(2)}`,
      )
      .join(" ");
  return (
    <div className="vbox">
      <svg className="ln" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path
          d={path(pts)}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.6"
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {pv.length ? (
          <path
            d={path(pv)}
            fill="none"
            stroke="var(--t3)"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>
      <div className="blabs">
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

function Compare({ model, episode, prev }: {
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
    <div
      className="cmp"
      title={`${prev.name} · ${label} ${fmt(base)} 播放`}
    >
      {label} <b style={{ color: "var(--t1)" }}>{fmt(base)}</b>
      {episode.views > 1 ? (
        <>
          {" "}· 本期 <b style={{ color: "var(--t1)" }}>{pct(episode.views, base)}</b>
        </>
      ) : (
        " · 本期发出后在这里对比"
      )}
    </div>
  );
}

function HeroVisual({ model, episode, prev }: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
  prev: LegacyPublishEpisode | null;
}) {
  return (
    <div className="vis">
      <CompBar model={model} episode={episode} />
      <div className="vt2">
        <Bars model={model} episode={episode} />
        <LineVisual model={model} episode={episode} prev={prev} />
      </div>
    </div>
  );
}

function PlatformTask({ model, task }: {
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
      <LegacyLogo platform={task.platform} dark />
      <div>
        <b>{model.PN[task.platform]}</b>
        <span>
          {on
            ? task.m
              ? model.slides.length > 1
                ? kfmt(task.m.views)
                : `${fmt(task.m.views)} 播放`
              : "已发布"
            : task.stateCn}
        </span>
      </div>
    </>
  );
  const tip = `${model.PN[task.platform]}  ${task.stateCn}${task.detail ? "\n" + task.detail : ""}`;
  return url ? (
    <a
      className={`pl ${stateClass}`}
      href={url}
      target="_blank"
      rel="noopener"
      data-tip={tip}
    >
      {content}
    </a>
  ) : (
    <div className={`pl ${stateClass}`} data-tip={tip}>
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
  heroRef,
  tabsRef,
}: {
  model: BoardModel;
  episode: LegacyPublishEpisode;
  prev: LegacyPublishEpisode | null;
  now: number;
  onSelect: (id: string) => void;
  heroRef: React.RefObject<HTMLDivElement | null>;
  tabsRef: React.RefObject<HTMLDivElement | null>;
}) {
  const at = epAt(episode);
  const published = episode.tasks.filter((task) => task.state === "published").length;
  const scheduled = episode.tasks.filter((task) => task.state === "scheduled").length;
  const todo = episode.tasks.filter((task) =>
    ["awaiting_user", "filled"].includes(task.state),
  ).length;
  const bad = episode.tasks.filter((task) =>
    ["failed", "not_logged_in"].includes(task.state),
  ).length;
  const planned = episode.tasks.filter((task) => task.state === "planned").length;
  const status = bad
    ? `${bad} 个平台异常`
    : todo
      ? `${todo} 个平台等你点发布`
      : planned === episode.tasks.filter((task) => task.state !== "skipped").length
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
  const [title, subtitle] = episode.name.split(/[｜|]/).map((part) => part.trim());
  const coverKey = episode.covers.includes("3x4")
    ? "3x4"
    : (episode.covers[0] ?? "");
  const cover = `/api/publish/episodes/${encodeURIComponent(episode.id)}/cover?k=${encodeURIComponent(coverKey)}`;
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

  return (
    <div className="panel hero" ref={heroRef}>
      {episode.covers.length ? (
        <>
          <div
            className="amb"
            style={{ backgroundImage: `url('${cover}')` }}
          />
          <div className="stage">
            <div className="float">
              <a
                className="cv"
                href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
              >
                <i className="edge" />
                <img src={cover} alt="" />
                <i className="glare" />
                <span className="tagz a">第 {episode.episode} 期</span>
                <span className="tagz b">
                  <i />
                  {published}/{episode.tasks.length} 平台已发布
                </span>
              </a>
            </div>
          </div>
        </>
      ) : null}
      <div className="inf">
        {model.slides.length > 1 ? (
          <div className="ctabs" ref={tabsRef}>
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
                (task) =>
                  task.state === "published" || task.state === "skipped",
              );
              const warn = slide.tasks.some((task) =>
                [
                  "failed",
                  "not_logged_in",
                  "awaiting_user",
                  "filled",
                ].includes(task.state),
              );
              const active = slide.id === episode.id;
              return (
                <button
                  type="button"
                  className={`ct${active ? " on" : ""}`}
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
        <div className="eyebrow">{eyebrow}</div>
        <h2>
          <span className="ht">{title}</span>
        </h2>
        {subtitle ? <div className="subt">{subtitle}</div> : null}
        <div className="when">
          <span id="cd">{countdown}</span>
          <span className="stx">{status}</span>
        </div>
        <div className="plats">
          {model.PL.map((platform) => taskOf(episode, platform))
            .filter((task): task is NonNullable<typeof task> => Boolean(task))
            .map((task) => (
              <PlatformTask key={task.platform} model={model} task={task} />
            ))}
        </div>
        <Numbers model={model} episode={episode} />
        <HeroVisual model={model} episode={episode} prev={prev} />
        <Compare model={model} episode={episode} prev={prev} />
      </div>
    </div>
  );
}

function drawFans(
  element: HTMLElement,
  model: BoardModel,
  days: string[],
  marks: Record<string, string>,
) {
  const width = element.clientWidth;
  const height = element.clientHeight;
  if (width < 60 || height < 60) return;
  const L = 40;
  const R = 56;
  const T = 22;
  const B = 20;
  const n = days.length;
  const pw = width - L - R;
  const ph = height - T - B;
  const band = pw / Math.max(n - 1, 1);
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
  if (!series.length) {
    element.innerHTML =
      '<div class="empty" style="position:absolute;inset:0">还没有粉丝记录</div>';
    return;
  }
  const totals = days.map((_, index) =>
    series.reduce((total, row) => total + (row.arr[index] ?? 0), 0),
  );
  const top = niceMax(Math.max(...totals, 1));
  const X = (index: number) => L + (n < 2 ? pw / 2 : index * band);
  const Y = (value: number) => T + ph - (value / top) * ph;
  let svg = `<svg width="${width}" height="${height}"><defs>${series
    .map(
      (row) =>
        `<linearGradient id="fg-${row.p}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--p-${row.p})" stop-opacity=".78"/><stop offset="1" stop-color="var(--p-${row.p})" stop-opacity=".3"/></linearGradient>`,
    )
    .join("")}</defs>`;
  for (const value of [0, top / 2, top])
    svg += `<line x1="${L}" x2="${width - R}" y1="${Y(value)}" y2="${Y(value)}" stroke="rgba(0,0,0,.07)"/><text x="${L - 6}" y="${Y(value) + 4}" text-anchor="end" font-size="11" fill="var(--t3)">${fmt(value)}</text>`;
  const acc = days.map(() => 0);
  const points: Array<Array<[number, number, number]>> = series.map(() => []);
  series.forEach((row, index) =>
    days.forEach((_, dayIndex) => {
      const base = acc[dayIndex] ?? 0;
      acc[dayIndex] = base + (row.arr[dayIndex] ?? 0);
      points[index]!.push([X(dayIndex), Y(acc[dayIndex]!), Y(base)]);
    }),
  );
  series.forEach((row, index) => {
    const topPoints = points[index]!;
    const bottomPoints = [...topPoints].reverse();
    svg += `<path d="M${topPoints
      .map((point) => `${point[0].toFixed(1)},${point[1].toFixed(1)}`)
      .join(" L")} L${bottomPoints
      .map((point) => `${point[0].toFixed(1)},${point[2].toFixed(1)}`)
      .join(" L")} Z" fill="url(#fg-${row.p})"/>`;
  });
  svg += `<polyline points="${totals
    .map((value, index) => `${X(index).toFixed(1)},${Y(value).toFixed(1)}`)
    .join(" ")}" fill="none" stroke="var(--t1)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity=".55"/>`;
  svg += `<circle cx="${X(n - 1).toFixed(1)}" cy="${Y(totals[n - 1]!).toFixed(1)}" r="4" fill="var(--accent)" stroke="#fff" stroke-width="1.5"/><text x="${(X(n - 1) + 8).toFixed(1)}" y="${(Y(totals[n - 1]!) + 4).toFixed(1)}" font-size="13" font-weight="700" fill="var(--t1)">${fmt(totals[n - 1])}</text>`;
  let lastLabel = -1e9;
  days.forEach((day, index) => {
    const mark = marks[day];
    const x = X(index);
    if (mark) {
      const next = days[index + 1] && marks[days[index + 1]!];
      const previous = days[index - 1] && marks[days[index - 1]!];
      let label = next ? "" : previous ? `${previous} / ${mark}` : mark;
      if (label && x - lastLabel < 130) label = "";
      else if (label) {
        lastLabel = x;
        if (label.length > 14) label = `${label.slice(0, 13)}…`;
      }
      svg += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${T - 6}" y2="${T + ph}" stroke="var(--accent)" stroke-opacity=".45" stroke-dasharray="3 3"/>`;
      if (label)
        svg += `<text x="${x.toFixed(1)}" y="${T - 9}" text-anchor="${index > n - 3 ? "end" : "middle"}" font-size="11" font-weight="600" fill="var(--accent)">${label}</text>`;
    }
    const net = index ? totals[index]! - totals[index - 1]! : 0;
    if (net)
      svg += `<circle cx="${x.toFixed(1)}" cy="${Y(totals[index]!).toFixed(1)}" r="3.2" fill="${net > 0 ? "var(--good)" : "var(--crit)"}" stroke="#fff" stroke-width="1.2"/>`;
    const tip = `${day.slice(5)}${mark ? `  ${mark} 发布` : ""}\n${series
      .map((row) => {
        const value = row.arr[index] ?? 0;
        const delta = value - (index ? (row.arr[index - 1] ?? 0) : value);
        return `${model.PN[row.p]} ${fmt(value)}${delta ? `（${sgn(delta)}）` : ""}`;
      })
      .join("\n")}\n合计 ${fmt(totals[index])}`;
    svg += `<rect x="${(x - band / 2).toFixed(1)}" y="${T}" width="${band.toFixed(1)}" height="${ph}" fill="transparent" data-tip="${tip}"/>`;
  });
  days.forEach((day, index) => {
    if ((index % 5 === 0 && n - 1 - index > 4) || index === n - 1)
      svg += `<text x="${X(index).toFixed(1)}" y="${height - 5}" text-anchor="${index === n - 1 ? "end" : "middle"}" font-size="11" fill="var(--t3)">${day.slice(5)}</text>`;
  });
  element.innerHTML = `${svg}</svg>`;
}

function FansChart({ model }: { model: BoardModel }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const draw = () =>
      drawFans(element, model, daysBack(30), model.marks);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [model]);
  return <div className="pb chart" id="c-fans" ref={ref} />;
}

function Sparkline({ model, platform }: { model: BoardModel; platform: string }) {
  const points = sparkPoints(model.F, platform);
  if (points.length < 3) return null;
  const values = points.map((point) => point.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const W = 200;
  const H = 40;
  const X = (index: number) => (index / (points.length - 1)) * W;
  const Y = (value: number) =>
    H - 3 - (high === low ? 0.5 : ((value - low) / (high - low)) * (H - 8));
  const line = values
    .map((value, index) => `${X(index).toFixed(1)},${Y(value).toFixed(1)}`)
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      data-tip={`${model.PN[platform]} 近 ${points.length} 天\n${fmt(values[0])} → ${fmt(values[values.length - 1])}`}
    >
      <defs>
        <linearGradient id={`sl-${platform}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={`var(--p-${platform})`} stopOpacity=".22" />
          <stop offset="1" stopColor={`var(--p-${platform})`} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${H} ${line} ${W},${H}`} fill={`url(#sl-${platform})`} />
      <polyline
        points={line}
        fill="none"
        stroke={`var(--p-${platform})`}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function PlatformCard({ model, platform }: { model: BoardModel; platform: string }) {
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
      className="panel pc"
      style={{ "--c": `var(--p-${platform})` } as CSSProperties}
    >
      <div className="nm">
        <LegacyLogo platform={platform} dark />
        {model.PN[platform]}
        <small>{FAN_WORD[platform] ?? "粉丝"}</small>
      </div>
      <div className="val">{kfmt(total)}</div>
      <div className="gl">
        <GainPill label="今日" value={dayGain} />
        <GainPill label="7 天" value={weekGain} />
        {dayGain == null && weekGain == null ? (
          <span className="gpill">今天开始记录</span>
        ) : null}
      </div>
      <div className="sp">
        <Sparkline model={model} platform={platform} />
      </div>
      <div className="ft">
        <div>
          <span title={model.pageCur?.name ?? ""}>{model.pageCur?.nick ?? "本期"}</span>
          <b>
            {online && currentMetric
              ? fmt(currentMetric.views)
              : currentTask
                ? currentTask.stateCn
                : "–"}
          </b>
        </div>
        <div>
          {refEpisode ? (
            <span title={refEpisode.name}>{refEpisode.nick}</span>
          ) : (
            "上期"
          )}
          <b>
            {refMetric ? fmt(refMetric.views) : "–"}
            {refMetric && (refMetric.views ?? 0) >= 50 ? (
              <span
                style={{
                  display: "block",
                  fontWeight: 400,
                  fontSize: 11.5,
                  color: "var(--t3)",
                }}
              >
                互动率 {pct(inter(refMetric), refMetric.views ?? 0, 1)}
              </span>
            ) : null}
          </b>
        </div>
      </div>
    </div>
  );
}

function insightRows(model: BoardModel): Array<{
  kind: string;
  tag: string;
  html: string;
}> {
  const out: Array<{ kind: string; tag: string; html: string }> = [];
  const add = (kind: string, tag: string, html: string) =>
    out.push({ kind, tag, html });
  const g7 = model.FANP.map((platform) => ({
    p: platform,
    v: gainN(model.F, platform, 7),
  }))
    .filter(
      (row): row is { p: string; v: number } => row.v != null,
    )
    .sort((a, b) => b.v - a.v);
  if (g7.length) {
    const total = g7.reduce((sum, row) => sum + row.v, 0);
    add(
      "k3",
      "涨粉",
      `近 7 天涨粉最多的是<b>${model.PN[g7[0]!.p]} ${sgn(g7[0]!.v)}</b>${
        g7.length > 1
          ? `，占 ${g7.map((row) => model.PN[row.p]).join("、")} 合计 ${sgn(total)} 的 <b>${pct(g7[0]!.v, total)}</b>`
          : ""
      }。`,
    );
  }
  if (model.ref?.schedule) {
    const day0 = model.ref.schedule.slice(0, 10);
    const platforms = model.FANP.filter(
      (platform) => netOn(model.F, platform, day0) != null,
    );
    const base: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const day = new Date(
        new Date(day0 + "T12:00").getTime() - i * 864e5,
      );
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
    if (platforms.length && avg > 0)
      add(
        "k3",
        "发布日",
        `「${model.ref.nick}」发布当天，${platforms
          .map((platform) => model.PN[platform])
          .join("、")}一共涨了 <b>${fmt(on)}</b> 粉，${
          on >= avg
            ? `是此前 7 天日均（${fmt(avg)}）的 <b>${(on / avg).toFixed(1)} 倍</b>`
            : `比此前 7 天日均（${fmt(avg)}）<b>少 ${((1 - on / avg) * 100).toFixed(0)}%</b>，这一期当天没有带来额外涨粉`
        }。`,
      );
  }
  if (model.ref) {
    const rows = model.PL.map((platform) => ({
      p: platform,
      m: metricOf(model.ref, platform),
    }))
      .filter(
        (row): row is { p: string; m: NonNullable<ReturnType<typeof metricOf>> } =>
          Boolean(row.m && (row.m.views ?? 0) >= 200),
      )
      .map((row) => ({
        ...row,
        r: inter(row.m) / (row.m.views ?? 1),
        f: (row.m.favorites ?? 0) / (row.m.views ?? 1),
      }));
    const top = [...rows].sort(
      (a, b) => (b.m.views ?? 0) - (a.m.views ?? 0),
    )[0];
    if (top && model.ref.views)
      add(
        "k2",
        "播放",
        `「${model.ref.nick}」<b>${pct(top.m.views ?? 0, model.ref.views)}</b> 的播放来自<b>${model.PN[top.p]}</b>（${fmt(top.m.views)} / ${fmt(model.ref.views)}）。`,
      );
    const byRate = [...rows].sort((a, b) => b.r - a.r);
    if (byRate.length >= 2) {
      const first = byRate[0]!;
      const last = byRate[byRate.length - 1]!;
      add(
        "",
        "互动",
        `互动率最高的是<b>${model.PN[first.p]} ${(first.r * 100).toFixed(1)}%</b>，最低的是${model.PN[last.p]} ${(last.r * 100).toFixed(1)}%，相差 <b>${(first.r / Math.max(last.r, 0.0001)).toFixed(0)} 倍</b>。`,
      );
    }
    const byFavorites = rows
      .filter((row) => row.m.favorites != null)
      .sort((a, b) => b.f - a.f)[0];
    if (byFavorites && byFavorites.f > 0)
      add(
        "",
        "收藏",
        `<b>${model.PN[byFavorites.p]}</b>每 100 次播放有 <b>${(byFavorites.f * 100).toFixed(1)}</b> 个收藏，是各平台里最把这期当干货存的。`,
      );
  }
  if (model.data.siteOn && !model.data.siteSalesOnly) {
    const channels = model.data.site.channels
      .filter(
        (channel) =>
          ["bilibili", "douyin", "xiaohongshu", "twitter", "youtube"].includes(
            channel.source,
          ) && (channel.reg ?? 0) >= 50,
      )
      .map((channel) => ({
        ...channel,
        r: (channel.vip ?? 0) / (channel.reg ?? 1),
      }))
      .sort((a, b) => b.r - a.r);
    if (channels.length >= 2) {
      const first = channels[0]!;
      const last = channels[channels.length - 1]!;
      add(
        "k4",
        "转化",
        `知识站里，来自<b>${first.label}</b>的注册有 <b>${(first.r * 100).toFixed(1)}%</b> 成了会员；${last.label} 带来 ${fmt(last.reg)} 个注册，只有 ${(last.r * 100).toFixed(1)}%。`,
      );
    }
  }
  return out.slice(0, 6);
}

function Insights({ model }: { model: BoardModel }) {
  const ref = useRef<HTMLDivElement>(null);
  const rows = insightRows(model);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const fit = () => {
      const children = [...element.children] as HTMLElement[];
      children.forEach((child) => {
        child.style.display = "";
      });
      if (window.innerWidth <= 1100) return;
      for (let index = children.length - 1; index > 0; index--) {
        if (element.scrollHeight <= element.clientHeight + 2) break;
        children[index]!.style.display = "none";
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [model]);
  if (!rows.length)
    return (
      <div className="panel">
        <div className="ph">
          <h3>数据分析</h3>
          <span className="note">按规则自动算，每天更新</span>
        </div>
        <div className="pb ins">
          <div className="empty">数据还不够，过两天这里会有结论</div>
        </div>
      </div>
    );
  return (
    <div className="panel">
      <div className="ph">
        <h3>数据分析</h3>
        <span className="note">按规则自动算，每天更新</span>
      </div>
      <div className="pb ins" ref={ref}>
        {rows.map((row, index) => (
          <div className="in" key={index}>
            <em className={row.kind}>{row.tag}</em>
            <div dangerouslySetInnerHTML={{ __html: row.html }} />
          </div>
        ))}
      </div>
    </div>
  );
}

function FansPanel({ model }: { model: BoardModel }) {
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
  const compLegend = model.fanRows.map((row) => (
    <span className={`cl${row.raw != null ? "" : " zero"}`} key={row.p}>
      <i className="dot" style={{ background: `var(--p-${row.p})` }} />
      {model.PN[row.p]}
      <b>{row.raw == null ? "–" : fmt(row.raw)}</b>
      <small>
        {row.raw == null
          ? "无记录"
          : model.fSum
            ? `${(((row.raw ?? 0) / model.fSum) * 100).toFixed(1)}%`
            : "0.0%"}
      </small>
    </span>
  ));
  const g1 = model.g1.length
    ? model.g1.reduce((a, b) => a + b, 0)
    : null;
  const g7 = model.g7.length
    ? model.g7.reduce((a, b) => a + b, 0)
    : null;
  const g30 = model.g30.length
    ? model.g30.reduce((a, b) => a + b, 0)
    : null;
  return (
    <div className="panel fans">
      <div className="ph">
        <h3>粉丝</h3>
        <span className="note">{model.FANP.length} 个平台合计，不含知识站</span>
      </div>
      <div className="headline">
        <div className="val xl">{fmt(model.fansTotal)}</div>
        <div className="g">
          <GainPill label="今日" value={g1} />
          <GainPill label="近 7 天" value={g7} />
          <GainPill label="近 30 天" value={g30} />
        </div>
      </div>
      <div className="fans-comp">
        <div className="comp-bar">
          {compSegments.length ? compSegments : <i />}
        </div>
        <div className="comp-legend">{compLegend}</div>
      </div>
      <div
        className="ph"
        style={{ margin: "8px 0 2px", flexWrap: "wrap", rowGap: 2 }}
      >
        <h3
          style={{
            fontSize: 12,
            color: "var(--t2)",
            fontWeight: 500,
            whiteSpace: "nowrap",
            flex: "1 1 100%",
          }}
        >
          粉丝走势 · 近 30 天（各平台堆叠）
        </h3>
        <span
          className="note"
          style={{
            flex: "1 1 100%",
            textAlign: "left",
            fontSize: 9.5,
            whiteSpace: "nowrap",
            overflow: "hidden",
          }}
        >
          {model.FANP.filter(
            (platform) => gainN(model.F, platform, 2) != null,
          ).map((platform) => (
            <span key={platform}>
              <i
                className="sw"
                style={{
                  width: 7,
                  height: 7,
                  margin: "0 4px 0 8px",
                  background: `var(--p-${platform})`,
                }}
              />
              {model.PN[platform]}
            </span>
          ))}
        </span>
      </div>
      <FansChart model={model} />
      <div className="cap">
        <span className="ht">
          {model.noHist.length
            ? `${model.noHist.map((platform) => model.PN[platform]).join("、")}后台不给历史，从今天开始记；涨跌只统计${model.cover7.map((platform) => model.PN[platform]).join("、") || "有历史的平台"}`
            : "全部平台都有记录"}
        </span>
      </div>
    </div>
  );
}

function salesUpdated(value: string | null): string {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(value))
    : "未同步";
}

function SalesPeriods({
  sales,
}: {
  sales: NonNullable<LegacyPublishBoard["site"]["sales"]>;
}) {
  const periods = [
    ["today", "当天"],
    ["week", "近 7 天"],
    ["month", "近 30 天"],
  ] as const;
  return (
    <div className="sales-periods">
      {periods.map(([key, label]) => {
        const period = sales.periods[key];
        return (
          <section className="sales-period" aria-label={label} key={key}>
            <h4>
              {label}
              {key === "today" ? (
                <span className="sales-live">进行中</span>
              ) : null}
            </h4>
            <dl>
              <div className="sales-paid">
                <dt>支付金额</dt>
                <dd>{salesMoney(period.revenue)}</dd>
              </div>
              <div>
                <dt>支付订单</dt>
                <dd>{fmt(period.orders)}</dd>
              </div>
              <div>
                <dt>退款金额</dt>
                <dd>{salesMoney(period.refund)}</dd>
              </div>
              <div>
                <dt>支付净额</dt>
                <dd>{salesMoney(period.net)}</dd>
              </div>
            </dl>
          </section>
        );
      })}
    </div>
  );
}

function SalesOrders({
  sales,
  limit,
}: {
  sales: NonNullable<LegacyPublishBoard["site"]["sales"]>;
  limit: number;
}) {
  const orders = sales.recentOrders.slice(0, limit);
  return (
    <>
      {sales.ordersError ? (
        <p className="sales-error" role="status">
          {sales.ordersError}
        </p>
      ) : null}
      {orders.length ? (
        <ol className="sales-orders">
          {orders.map((order) => (
            <li key={order.id} data-sales-order={order.id}>
              <div className="sales-order-title" title={order.title}>
                {order.title}
              </div>
              <b>{salesMoney(order.amount)}</b>
              <time>{order.time?.slice(5, 16) || "–"}</time>
              <span
                className={`sales-state ${
                  [
                    "paid",
                    "pending",
                    "closed",
                    "refunded",
                    "refunding",
                    "partial_refund",
                  ].includes(order.kind ?? "")
                    ? order.kind
                    : ""
                }`}
              >
                {order.status}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <div className="sales-empty">
          {sales.ordersSyncedAt ? "暂无订单" : "订单未同步"}
        </div>
      )}
    </>
  );
}

function SalesChart({
  rows,
}: {
  rows: NonNullable<LegacyPublishBoard["site"]["sales"]>["trend"];
}) {
  const data = rows.slice(-30);
  const max = niceMax(Math.max(1, ...data.map((row) => row.revenue ?? 0)));
  const width = 640;
  const left = 52;
  const right = 8;
  const top = 12;
  const bottom = 24;
  const height = 164;
  const band = (width - left - right) / Math.max(1, data.length);
  const y = (value: number) =>
    top + (height - top - bottom) * (1 - value / max);
  if (!data.length) return <div className="sales-empty">趋势未同步</div>;
  return (
    <svg
      className="sales-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="近 30 天支付金额趋势"
    >
      {[0, max / 2, max].map((value) => (
        <g key={value}>
          <line
            x1={left}
            x2={width - right}
            y1={y(value)}
            y2={y(value)}
          />
          <text x={left - 8} y={y(value) + 4} textAnchor="end">
            {value >= 10000 ? `${value / 10000}万` : fmt(value)}
          </text>
        </g>
      ))}
      {data.map((row, index) => {
        const valid =
          row.revenue != null && Number.isFinite(row.revenue);
        const x = left + index * band + band * 0.18;
        return (
          <g key={row.day}>
            {valid ? (
              <rect
                x={x.toFixed(1)}
                y={y(row.revenue ?? 0).toFixed(1)}
                width={(band * 0.64).toFixed(1)}
                height={Math.max(
                  (row.revenue ?? 0) > 0 ? 1 : 0,
                  y(0) - y(row.revenue ?? 0),
                ).toFixed(1)}
                rx="2"
                opacity={
                  row.provisional
                    ? ".5"
                    : index >= data.length - 7
                      ? "1"
                      : ".35"
                }
              >
                <title>
                  {row.day} {salesMoney(row.revenue)}
                  {row.provisional ? " 进行中" : ""}
                </title>
              </rect>
            ) : null}
            {index === 0 ||
            index === data.length - 1 ||
            (index % 7 === 0 && data.length - 1 - index >= 3) ? (
              <text
                x={(x + band * 0.32).toFixed(1)}
                y={height - 5}
                textAnchor={
                  index === data.length - 1 ? "end" : "middle"
                }
              >
                {row.day.slice(5)}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

function SalesDashboard({
  model,
  onSync,
  busy,
}: {
  model: BoardModel;
  onSync: () => void;
  busy: boolean;
}) {
  const sales = model.data.site.sales;
  if (!sales) return <SalesStrip model={model} />;
  const syncBusy =
    busy ||
    model.data.actions.some(
      (action) => action.type === "board" && !action.done,
    );
  return (
    <section
      className="panel sales-dashboard"
      aria-label={`${model.PN.zsz}销售`}
    >
      <header className="sales-header">
        <h3>{model.PN.zsz}</h3>
        <time>更新 {salesUpdated(sales.syncedAt)}</time>
        <div className="sales-controls">
          <button
            type="button"
            className="btn"
            data-sales-sync
            aria-label="同步小鹅通数据"
            disabled={syncBusy}
            onClick={onSync}
          >
            {syncBusy ? "同步中…" : "同步"}
          </button>
          <a href="#/convert">销售详情 ›</a>
        </div>
      </header>
      <SalesPeriods sales={sales} />
      {sales.error ? (
        <p className="sales-error" role="status">
          {sales.error}
        </p>
      ) : null}
      <div className="sales-bottom">
        <div className="sales-trend">
          <h4>近 30 天支付金额</h4>
          <SalesChart rows={sales.trend} />
        </div>
        <div className="sales-activity">
          <h4>
            订单动态 <time>{salesUpdated(sales.ordersSyncedAt)}</time>
          </h4>
          <SalesOrders sales={sales} limit={5} />
        </div>
      </div>
    </section>
  );
}

function SalesStrip({ model }: { model: BoardModel }) {
  if (!model.data.siteOn) return null;
  if (model.data.siteSalesOnly) {
    return (
      <a className="panel strip" href="#/convert">
        <h3>{model.PN.zsz}</h3>
        <span>{model.data.site.sales ? "" : "未同步"}</span>
        <span className="go">销售详情 ›</span>
      </a>
    );
  }
  const week = model.l7;
  const sum = (key: "reg" | "vip" | "orders" | "revenue") =>
    week.reduce((total, row) => total + (row[key] ?? 0), 0);
  const feed = model.data.feed[0];
  return (
    <a className="panel strip" href="#/convert">
      <h3>{model.PN.zsz} · 近 7 天</h3>
      <span>
        新注册<b>{fmt(sum("reg"))}</b>
      </span>
      <span>
        新会员<b>{fmt(sum("vip"))}</b>
      </span>
      <span>
        订单<b>{fmt(sum("orders"))}</b>
      </span>
      <span>
        收入<b>¥{fmt(sum("revenue"))}</b>
      </span>
      <span className="feedline">
        {feed
          ? `最近动态：${new Date(feed.ts).getHours().toString().padStart(2, "0")}:${new Date(feed.ts).getMinutes().toString().padStart(2, "0")} ${feed.nick ? `「${feed.nick}」` : ""}${feed.platform} ${feed.action}${feed.result ? ` · ${feed.result}` : ""}`
          : ""}
      </span>
      <span className="go">转化详情 ›</span>
    </a>
  );
}

function useTooltip(
  ref: React.RefObject<HTMLDivElement | null>,
  model: BoardModel | null,
) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const tip = root.querySelector<HTMLElement>("#tip");
    if (!tip) return;
    const move = (event: MouseEvent) => {
      const target = (event.target as HTMLElement | null)?.closest?.(
        "[data-tip]",
      ) as HTMLElement | null;
      if (!target) {
        tip.style.display = "none";
        return;
      }
      tip.textContent = target.dataset.tip ?? "";
      tip.style.display = "block";
      const width = tip.offsetWidth;
      tip.style.left = `${Math.min(window.innerWidth - width - 8, event.clientX + 14)}px`;
      tip.style.top = `${Math.max(8, event.clientY - 34)}px`;
    };
    root.addEventListener("mousemove", move);
    return () => root.removeEventListener("mousemove", move);
  }, [ref, model]);
}

function useTilt(
  ref: React.RefObject<HTMLDivElement | null>,
  model: BoardModel | null,
) {
  useEffect(() => {
    if (!window.matchMedia("(hover:hover)").matches) return;
    const root = ref.current;
    if (!root) return;
    let last: HTMLElement | null = null;
    const move = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const hero = target?.closest?.(".hero") as HTMLElement | null;
      if (hero) {
        const rect = hero.getBoundingClientRect();
        const cover = hero.querySelector(".cv") as HTMLElement | null;
        if (cover) {
          cover.style.setProperty(
            "--hy",
            `${(((event.clientX - rect.left) / rect.width - 0.5) * 22).toFixed(2)}deg`,
          );
          cover.style.setProperty(
            "--hx",
            `${((0.5 - (event.clientY - rect.top) / rect.height) * 14).toFixed(2)}deg`,
          );
        }
      } else {
        const cover = root.querySelector(".hero .cv") as HTMLElement | null;
        if (cover) {
          cover.style.setProperty("--hy", "0deg");
          cover.style.setProperty("--hx", "0deg");
        }
      }
      const element = target?.closest?.(".panel:not(.hero),.node") as HTMLElement | null;
      if (last && last !== element) {
        last.style.setProperty("--rx", "0deg");
        last.style.setProperty("--ry", "0deg");
      }
      last = element;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      const k = Math.min(1, 420 / rect.width) * 2.2;
      element.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
      element.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
      element.style.setProperty("--ry", `${((x - 0.5) * k).toFixed(2)}deg`);
      element.style.setProperty("--rx", `${((0.5 - y) * k).toFixed(2)}deg`);
    };
    root.addEventListener("mousemove", move);
    return () => root.removeEventListener("mousemove", move);
  }, [ref, model]);
}

function fitOne(element: HTMLElement | null): boolean {
  if (!element) return false;
  const span = (element.querySelector(".ht") as HTMLElement | null) ?? element;
  element.classList.remove("scroll");
  element.style.removeProperty("--dx");
  span.style.transform = "";
  const available =
    element.clientWidth || element.parentElement?.clientWidth || 0;
  const width = span.getBoundingClientRect().width;
  if (!available || width <= available + 1) return false;
  const dx = Math.ceil(width - available + 12);
  element.style.setProperty("--dx", `-${dx}px`);
  element.style.setProperty(
    "--dur",
    `${Math.max(8, Math.min(22, Math.round(dx / 6) + 8))}s`,
  );
  element.classList.add("scroll");
  return true;
}

function useFitText(
  ref: React.RefObject<HTMLDivElement | null>,
  model: BoardModel | null,
) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const fit = () => {
      fitOne(root.querySelector(".hero h2"));
      root.querySelectorAll<HTMLElement>(".fans .cap").forEach((element) => {
        fitOne(element);
      });
    };
    const frame = requestAnimationFrame(fit);
    const observer = new ResizeObserver(fit);
    const hero = root.querySelector(".hero");
    if (hero) observer.observe(hero);
    void document.fonts?.ready.then(fit);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [model]);
}

function useCountUp(
  ref: React.RefObject<HTMLDivElement | null>,
  ready: boolean,
) {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current || !ref.current) return;
    if (window.matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    done.current = true;
    ref.current.querySelectorAll<HTMLElement>(".val").forEach((element) => {
      const match = element.textContent?.match(/^(\D*)([\d,]+)(\D*)$/);
      if (!match) return;
      const to = Number(match[2]!.replace(/,/g, ""));
      const start = performance.now();
      const step = (time: number) => {
        const k = Math.min(1, (time - start) / 1100);
        const eased = 1 - Math.pow(1 - k, 4);
        element.textContent =
          match[1]! +
          Math.round(to * eased).toLocaleString("en-US") +
          match[3]!;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }, [ref, ready]);
}

export function OperationsBoardPage() {
  const [data, setData] = useState<LegacyPublishBoard | null>(null);
  const [error, setError] = useState("");
  const [slideId, setSlideId] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [salesBusy, setSalesBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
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

  const runSalesSync = async () => {
    setSalesBusy(true);
    setError("");
    try {
      await api.publishSyncSales();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSalesBusy(false);
    }
  };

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
    const timer = window.setInterval(() => {
      if (Date.now() < pauseRef.current) return;
      if (heroRef.current?.matches(":hover")) return;
      const current = model.slides.findIndex(
        (episode) => episode.id === model.cur?.id,
      );
      const next = model.slides[(current + 1) % model.slides.length];
      if (next) setSlideId(next.id);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [model]);

  useEffect(() => {
    const tabs = tabsRef.current;
    const active = tabs?.querySelector<HTMLElement>(".ct.on");
    if (tabs && active)
      tabs.scrollLeft = Math.max(
        0,
        active.offsetLeft - tabs.offsetLeft - 40,
      );
  }, [model?.cur?.id]);

  useTooltip(rootRef, model);
  useTilt(rootRef, model);
  useFitText(rootRef, model);
  useCountUp(rootRef, Boolean(model));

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

  if (!model)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ height: "60vh" }}>
            加载中…
          </div>
        </div>
      </LegacyShadow>
    );

  return (
    <LegacyShadow>
      <div className="board-host" ref={rootRef}>
        <div
          className="bgfx"
          style={{ position: "absolute", inset: 0 }}
        >
          <i />
          <i />
          <i />
        </div>
        <div
          className="screen"
          style={{
            height: "100%",
            gridTemplateRows: "minmax(0,1.55fr) minmax(0,1fr) auto",
          }}
        >
          <div className="r1">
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
                heroRef={heroRef}
                tabsRef={tabsRef}
              />
            ) : (
              <div className="panel hero">
                <div className="empty">还没有登记的期数</div>
              </div>
            )}
            <FansPanel model={model} />
            <Insights model={model} />
          </div>
          <div
            className="cards"
            style={{ "--n": model.PL.length } as CSSProperties}
          >
            {model.PL.map((platform) => (
              <PlatformCard key={platform} model={model} platform={platform} />
            ))}
          </div>
          {model.data.siteSalesOnly ? (
            <SalesDashboard
              model={model}
              onSync={() => void runSalesSync()}
              busy={salesBusy}
            />
          ) : (
            <SalesStrip model={model} />
          )}
        </div>
        <div id="tip" style={{ position: "fixed" }} />
      </div>
    </LegacyShadow>
  );
}
