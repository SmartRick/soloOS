import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  api,
  type LegacyPublishEpisode,
  type LegacyPublishTask,
} from "../api";
import { LegacyShadow } from "../components/LegacyShadow";
import {
  coverUrl,
  fmt,
  hm,
  pad,
  whenMs,
} from "../components/publish-format";

type CalendarEpisode = LegacyPublishEpisode & { __solo?: LegacyPublishTask };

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
      ? ["ok", `已发 ${states.filter((state) => state === "published").length}/${episode.tasks.length} 家`]
      : ["ok", "已发布"];
  if (states.some((state) => state === "published"))
    return ["ok", "已发 · 部分待发"];
  if (states.some((state) => state === "planned"))
    return ["plan", "计划中"];
  return ["sch", "已定时"];
}

export function OperationsCalendarPage() {
  const navigate = useNavigate();
  const [episodes, setEpisodes] = useState<LegacyPublishEpisode[] | null>(null);
  const [error, setError] = useState("");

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
    const dow = (now.getDay() + 6) % 7;
    const monday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - dow - 7,
    );
    const days = Array.from(
      { length: 28 },
      (_, index) => new Date(monday.getTime() + index * DAY),
    );
    const today = dayKey(now);
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );
    const by = new Map<string, CalendarEpisode[]>();
    const push = (key: string, value: CalendarEpisode) => {
      const list = by.get(key) ?? [];
      list.push(value);
      by.set(key, list);
    };

    for (const episode of episodes ?? []) {
      push(
        dayKey(new Date(episode.publishAt || episode.schedule || episode.createdAt)),
        episode,
      );
    }
    for (const episode of episodes ?? []) {
      const anchor = dayKey(
        new Date(episode.publishAt || episode.schedule || episode.createdAt),
      );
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

    return { now, days, today, todayStart, by };
  }, [episodes]);

  return (
    <LegacyShadow>
      <div className="bgfx">
        <i />
        <i />
        <i />
      </div>
      <div className="page">
        {error ? (
          <div className="empty" style={{ height: "60vh" }}>
            出错了：{error}
          </div>
        ) : episodes === null ? (
          <div className="empty" style={{ height: "60vh" }}>
            加载中…
          </div>
        ) : (
          <>
            <div className="panel cal">
              <div className="cal-h">
                {"一二三四五六日".split("").map((day) => (
                  <div key={day}>周{day}</div>
                ))}
              </div>
              <div className="cal-g">
                {calendar.days.map((date) => {
                  const key = dayKey(date);
                  const list = calendar.by.get(key) ?? [];
                  const isPast = date < calendar.todayStart;
                  return (
                    <div
                      className={
                        "cal-d" +
                        (key === calendar.today ? " today" : "") +
                        (isPast ? " past" : "")
                      }
                      key={key}
                    >
                      <div className="cal-n">
                        {date.getDate() === 1 || date === calendar.days[0]
                          ? `${date.getMonth() + 1}/`
                          : ""}
                        {date.getDate()}
                        {key === calendar.today ? <span>今天</span> : null}
                      </div>
                      {list.map((episode) => {
                        const img =
                          episode.covers.length ? (
                            <img
                              src={coverUrl(episode)}
                              alt=""
                            />
                          ) : null;
                        if (episode.__solo) {
                          const solo = episode.__solo;
                          const pend = PEND.has(solo.state);
                          const ms = whenMs(solo.publishedAt);
                          const at = Number.isFinite(ms)
                            ? new Date(ms)
                            : null;
                          const label = pend
                            ? solo.name
                            : solo.publishedTitle || solo.name;
                          return (
                            <a
                              className={`cal-e ${pend ? "todo" : "ok"}`}
                              href={`#/ep/${encodeURIComponent(episode.id)}`}
                              key={`${episode.id}-solo-${solo.platform}`}
                              title={`${episode.name} · ${label}`}
                              onClick={(event) => {
                                event.preventDefault();
                                navigate(
                                  `/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`,
                                );
                              }}
                            >
                              {img}
                              <div>
                                <b>{label}</b>
                                <span>
                                  <i />
                                  {pend
                                    ? "等你点发布"
                                    : `${solo.name} · ${at ? `${pad(at.getHours())}:${pad(at.getMinutes())} · ` : ""}已发布`}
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
                          .join(" / ");
                        return (
                          <a
                            className={`cal-e ${state}`}
                            href={`#/ep/${encodeURIComponent(episode.id)}`}
                            key={episode.id}
                            title={`${episode.name}${tip ? ` · ${tip}` : ""}`}
                            onClick={(event) => {
                              event.preventDefault();
                              navigate(
                                `/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`,
                              );
                            }}
                          >
                            {img}
                            <div>
                              <b>{episode.nick}</b>
                              <span>
                                <i />
                                {span} · {label}
                                {episode.views > 1
                                  ? ` · ${fmt(episode.views)}`
                                  : ""}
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
            <div className="cal-lg">
              <span>
                <i className="ok" />
                已发布
              </span>
              <span>
                <i className="sch" />
                已定时
              </span>
              <span>
                <i className="todo" />
                等你点发布
              </span>
              <span>
                <i className="plan" />
                计划中
              </span>
              <span>
                <i className="bad" />
                异常
              </span>
            </div>
          </>
        )}
      </div>
    </LegacyShadow>
  );
}
