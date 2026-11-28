import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, type LegacyPublishEpisode } from "../api";
import { LegacyShadow } from "../components/LegacyShadow";

const pad = (value: number) => String(value).padStart(2, "0");

function when(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fmt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function coverUrl(episode: LegacyPublishEpisode): string {
  const key = episode.covers.includes("4x3")
    ? "4x3"
    : (episode.covers[0] ?? "");
  return `/api/publish/episodes/${encodeURIComponent(episode.id)}/cover?k=${encodeURIComponent(key)}&v=${encodeURIComponent(episode.coverVer)}`;
}

export function OperationsArchivePage() {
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

  return (
    <LegacyShadow>
      <div className="bgfx">
        <i />
        <i />
        <i />
      </div>
      <div className="page">
        <div className="h1">档案</div>
        {error ? (
          <div className="empty" style={{ height: "60vh" }}>
            出错了：{error}
          </div>
        ) : episodes === null ? (
          <div className="empty" style={{ height: "60vh" }}>
            加载中…
          </div>
        ) : !episodes.length ? (
          <p className="lead">还没有登记的期数。</p>
        ) : (
          <>
            <p className="lead">每一期发了什么、发到哪、数据怎么样。</p>
            <div className="wall">
              {episodes.map((episode) => {
                const published = episode.tasks.filter(
                  (task) => task.state === "published",
                ).length;
                const total = episode.tasks.filter(
                  (task) => task.state !== "skipped",
                ).length;
                return (
                  <a
                    className="panel poster"
                    href={`#/ep/${encodeURIComponent(episode.id)}`}
                    key={episode.id}
                    onClick={(event) => {
                      event.preventDefault();
                      navigate(
                        `/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`,
                      );
                    }}
                  >
                    <div
                      className="im"
                      style={
                        episode.covers.length
                          ? { backgroundImage: `url('${coverUrl(episode)}')` }
                          : undefined
                      }
                    />
                    <div className="tx">
                      <div className="ep">
                        第 {episode.episode ?? ""} 期 ·{" "}
                        {when(
                          episode.publishAt ||
                            episode.schedule ||
                            episode.createdAt,
                        )}
                      </div>
                      <h3>{episode.name}</h3>
                      <div className="mt">
                        <span className="gpill">
                          {episode.views > 1
                            ? `${fmt(episode.views)} 播放`
                            : "还没有播放数据"}
                        </span>
                        <span className="gpill">
                          {published}/{total} 已发布
                        </span>
                      </div>
                    </div>
                  </a>
                );
              })}
            </div>
          </>
        )}
      </div>
    </LegacyShadow>
  );
}
