import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import { useNavigate } from "react-router";
import {
  CaretLeftIcon,
  CaretRightIcon,
  PlusIcon,
} from "@phosphor-icons/react";
import {
  api,
  type LegacyPublishEpisode,
  type LegacyPublishTask,
} from "../api";
import { Button } from "../components/ui";
import { FilterTabs, Notice } from "../components/WorkspaceUi";
import {
  coverUrl,
  fmt,
  hm,
  pad,
  whenMs,
} from "../components/publish-format";
import { getLunarDayInfo } from "../lib/lunar";
import type { Page } from "../navigation";

type CalendarEpisode = LegacyPublishEpisode & { __solo?: LegacyPublishTask };
type CalendarMode = "4weeks" | "month";

const DAY = 864e5;
const PEND = new Set(["awaiting_user", "filled"]);

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function statusOf(episode: LegacyPublishEpisode): [string, string] {
  const live = episode.tasks.filter((task) => !PEND.has(task.state));
  const states = live.map((task) => task.state);
  const todo = episode.tasks.length - live.length;
  if (!live.length) return ["todo", "等你点发布"];
  if (states.some((state) => ["failed", "not_logged_in"].includes(state)))
    return ["bad", "异常"];
  if (states.every((state) => state === "published" || state === "skipped"))
    return todo
      ? [
          "ok",
          `已发 ${states.filter((state) => state === "published").length}/${episode.tasks.length} 家`,
        ]
      : ["ok", "已发布"];
  if (states.some((state) => state === "published"))
    return ["ok", "已发 · 部分待发"];
  if (states.some((state) => state === "planned")) return ["plan", "计划中"];
  return ["sch", "已定时"];
}

export function OperationsCalendarPage({
  onNavigate: _onNavigate,
}: {
  onNavigate?: (page: Page) => void;
}) {
  const navigate = useNavigate();
  const [episodes, setEpisodes] = useState<LegacyPublishEpisode[] | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<CalendarMode>("4weeks");
  const [offset, setOffset] = useState(0);

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await api.publishLegacyOverview();
      setEpisodes(result.episodes);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const calendar = useMemo(() => {
    const now = new Date();
    const today = dayKey(now);
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );

    let days: Date[] = [];
    let focusMonth: number | null = null;
    let rangeLabel = "";
    let rows = 4;

    if (mode === "4weeks") {
      const dow = (now.getDay() + 6) % 7;
      const monday = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - dow - 7 + offset * 7,
      );
      days = Array.from(
        { length: 28 },
        (_, index) => new Date(monday.getTime() + index * DAY),
      );
      const first = days[0]!;
      const last = days[days.length - 1]!;
      rangeLabel = `${first.getFullYear()}年 ${first.getMonth() + 1}/${first.getDate()} – ${last.getMonth() + 1}/${last.getDate()}`;
      rows = 4;
    } else {
      const firstOfMonth = new Date(
        now.getFullYear(),
        now.getMonth() + offset,
        1,
      );
      focusMonth = firstOfMonth.getMonth();
      rangeLabel = `${firstOfMonth.getFullYear()}年 ${firstOfMonth.getMonth() + 1}月`;
      const startDow = (firstOfMonth.getDay() + 6) % 7;
      const gridStart = new Date(
        firstOfMonth.getFullYear(),
        firstOfMonth.getMonth(),
        1 - startDow,
      );
      const daysInMonth = new Date(
        firstOfMonth.getFullYear(),
        firstOfMonth.getMonth() + 1,
        0,
      ).getDate();
      const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;
      rows = totalCells / 7;
      days = Array.from(
        { length: totalCells },
        (_, index) => new Date(gridStart.getTime() + index * DAY),
      );
    }

    const by = new Map<string, CalendarEpisode[]>();
    const push = (key: string, value: CalendarEpisode) => {
      const list = by.get(key) ?? [];
      list.push(value);
      by.set(key, list);
    };

    for (const episode of episodes ?? []) {
      const raw = episode.publishAt || episode.schedule || episode.createdAt;
      const date = new Date(raw);
      if (!Number.isNaN(date.getTime())) push(dayKey(date), episode);
    }
    for (const episode of episodes ?? []) {
      const anchorDate = new Date(
        episode.publishAt || episode.schedule || episode.createdAt,
      );
      const anchor = Number.isNaN(anchorDate.getTime())
        ? ""
        : dayKey(anchorDate);
      for (const task of episode.tasks) {
        const ms = whenMs(task.publishedAt);
        if (PEND.has(task.state)) {
          push(today, { ...episode, __solo: task });
          continue;
        }
        if (task.state === "published" && Number.isFinite(ms)) {
          const key = dayKey(new Date(ms));
          if (key !== anchor) push(key, { ...episode, __solo: task });
        }
      }
    }

    return { days, rows, focusMonth, rangeLabel, today, todayStart, by };
  }, [episodes, mode, offset]);

  const openEpisode = (id: string) =>
    navigate(`/publishing?view=${encodeURIComponent(`#/ep/${id}`)}`);
  const createOnDate = (dateStr?: string) =>
    navigate(
      dateStr
        ? `/publishing?new=1&date=${encodeURIComponent(dateStr)}`
        : "/publishing?new=1",
    );

  return (
    <div className="ops-cal-page">
      {error ? (
        <Notice message={error} error onClose={() => setError("")} />
      ) : null}

      <div className="ops-cal-bar">
        <div className="ops-cal-nav">
          <h2 className="ops-cal-title">{calendar.rangeLabel}</h2>
          <Button
            size="sm"
            aria-label="上一区间"
            onClick={() => setOffset((value) => value - 1)}
          >
            <CaretLeftIcon size={15} weight="bold" />
          </Button>
          <Button
            size="sm"
            disabled={offset === 0}
            onClick={() => setOffset(0)}
          >
            今天
          </Button>
          <Button
            size="sm"
            aria-label="下一区间"
            onClick={() => setOffset((value) => value + 1)}
          >
            <CaretRightIcon size={15} weight="bold" />
          </Button>
          <FilterTabs
            value={mode}
            onChange={(next) => {
              setMode(next as CalendarMode);
              setOffset(0);
            }}
            items={[
              { id: "4weeks", label: "4 周滚动" },
              { id: "month", label: "整月视图" },
            ]}
          />
        </div>

        <div className="row wrap" style={{ gap: 14 }}>
          <div className="ops-cal-legend">
            <span>
              <i className="ops-cal-dot ok" />
              已发布
            </span>
            <span>
              <i className="ops-cal-dot sch" />
              已定时
            </span>
            <span>
              <i className="ops-cal-dot todo" />
              等你点发布
            </span>
            <span>
              <i className="ops-cal-dot plan" />
              计划中
            </span>
            <span>
              <i className="ops-cal-dot bad" />
              异常
            </span>
          </div>
          <Button size="sm" variant="primary" onClick={() => createOnDate()}>
            <PlusIcon size={14} weight="bold" />
            新建排期
          </Button>
        </div>
      </div>

      {episodes === null && !error ? (
        <div className="ops-panel ops-empty-hero">
          <p>正在加载发布日历…</p>
        </div>
      ) : (
        <div className="ops-panel ops-cal-card">
          <div className="ops-cal-head">
            {"一二三四五六日".split("").map((day) => (
              <div key={day}>周{day}</div>
            ))}
          </div>
          <div
            className="ops-cal-grid"
            style={{ "--cal-rows": calendar.rows } as CSSProperties}
          >
            {calendar.days.map((date) => {
              const key = dayKey(date);
              const list = calendar.by.get(key) ?? [];
              const isToday = key === calendar.today;
              const isPast = date < calendar.todayStart;
              const isOutside =
                calendar.focusMonth !== null &&
                date.getMonth() !== calendar.focusMonth;
              const isWeekend = date.getDay() === 0 || date.getDay() === 6;
              const lunar = getLunarDayInfo(date);
              const extraTags = lunar.tags.filter((t) => t !== lunar.label);
              const dayTooltip = [
                `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`,
                lunar.lunarFull,
                lunar.tags.length ? `节日/节气：${lunar.tags.join(" · ")}` : "",
              ]
                .filter(Boolean)
                .join("\n");
              return (
                <div
                  className={[
                    "ops-cal-day",
                    isToday ? "is-today" : "",
                    isPast ? "is-past" : "",
                    isOutside ? "is-outside" : "",
                    isWeekend ? "is-weekend" : "",
                    lunar.kind === "festival" ? "has-festival" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  key={key}
                >
                  <div className="ops-cal-day-head" title={dayTooltip}>
                    <div className="ops-cal-date-group">
                      <span className="ops-cal-num">
                        {date.getDate() === 1 || date === calendar.days[0]
                          ? `${date.getMonth() + 1}/`
                          : ""}
                        {date.getDate()}
                      </span>
                      <span
                        className={`ops-cal-lunar is-${lunar.kind}`}
                        title={
                          extraTags.length
                            ? `${lunar.lunarShort} · ${lunar.tags.join(" / ")}`
                            : lunar.lunarShort
                        }
                      >
                        {lunar.label}
                      </span>
                      {isToday ? (
                        <span className="ops-cal-today-tag">今天</span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="ops-cal-add"
                      title={`在 ${key}（${lunar.lunarShort}）新建发布排期`}
                      aria-label={`在 ${key} 新建发布排期`}
                      onClick={() => createOnDate(key)}
                    >
                      <PlusIcon size={13} weight="bold" />
                    </button>
                  </div>

                  {list.map((episode) => {
                    const img = episode.covers.length ? (
                      <img src={coverUrl(episode)} alt="" />
                    ) : null;
                    if (episode.__solo) {
                      const solo = episode.__solo;
                      const pend = PEND.has(solo.state);
                      const ms = whenMs(solo.publishedAt);
                      const at = Number.isFinite(ms) ? new Date(ms) : null;
                      const label = pend
                        ? `${episode.nick} · ${solo.name}`
                        : solo.publishedTitle || solo.name;
                      return (
                        <a
                          className={`ops-cal-event ${pend ? "todo" : "ok"}`}
                          href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
                          key={`${episode.id}-solo-${solo.platform}`}
                          data-tip={`${episode.name}\n${solo.name} · ${pend ? "等你点发布" : "已发布"}`}
                          onClick={(event) => {
                            event.preventDefault();
                            openEpisode(episode.id);
                          }}
                        >
                          {img}
                          <div>
                            <b>{label}</b>
                            <span>
                              <i
                                className={`ops-cal-dot ${pend ? "todo" : "ok"}`}
                              />
                              {pend
                                ? "等你点发布"
                                : `${solo.name}${at ? ` · ${pad(at.getHours())}:${pad(at.getMinutes())}` : ""}`}
                            </span>
                          </div>
                        </a>
                      );
                    }
                    const [state, label] = statusOf(episode);
                    const at = new Date(
                      episode.publishAt ||
                        episode.schedule ||
                        episode.createdAt,
                    );
                    const published = episode.tasks
                      .filter(
                        (task) =>
                          task.state === "published" &&
                          Number.isFinite(whenMs(task.publishedAt)),
                      )
                      .map((task) => ({
                        p: task.name,
                        ms: whenMs(task.publishedAt),
                      }))
                      .sort((a, b) => a.ms - b.ms);
                    const span =
                      published.length > 1 &&
                      hm(published[0]!.ms) !==
                        hm(published[published.length - 1]!.ms)
                        ? `${hm(published[0]!.ms)}–${hm(published[published.length - 1]!.ms)}`
                        : `${pad(at.getHours())}:${pad(at.getMinutes())}`;
                    const tip = published
                      .map((item) => `${item.p} ${hm(item.ms)}`)
                      .join("\n");
                    return (
                      <a
                        className={`ops-cal-event ${state}`}
                        href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
                        key={episode.id}
                        data-tip={`${episode.name}\n${span} · ${label}${tip ? `\n${tip}` : ""}`}
                        onClick={(event) => {
                          event.preventDefault();
                          openEpisode(episode.id);
                        }}
                      >
                        {img}
                        <div>
                          <b>{episode.nick}</b>
                          <span>
                            <i className={`ops-cal-dot ${state}`} />
                            {span} · {label}
                            {episode.views > 1 ? ` · ${fmt(episode.views)}` : ""}
                          </span>
                        </div>
                      </a>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
