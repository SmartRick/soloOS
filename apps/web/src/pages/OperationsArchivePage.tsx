import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  PUBLISH_PLATFORMS,
  type LibraryItem,
  type PublishPlatform,
} from "@maitian/shared";
import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  CopyIcon,
  FolderOpenIcon,
  LightbulbIcon,
  PaperPlaneTiltIcon,
  PlayIcon,
  PlusIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import {
  api,
  type Health,
  type LegacyPublishBoard,
  type LegacyPublishEpisode,
  type PublishValidateResult,
} from "../api";
import { usePersona } from "../state/persona";
import { LegacyLogo } from "../components/LegacyLogo";
import {
  AppleSwitch,
  PlatformChip,
  ReadinessStrip,
  StatusChip,
} from "../components/PublishUi";
import { Button, RequiredMark } from "../components/ui";
import {
  FilterTabs,
  Notice,
  Panel,
  SearchBox,
} from "../components/WorkspaceUi";
import { stageLabel } from "../components/LibraryEditor";
import { coverUrl, fmt, when } from "../components/publish-format";
import type { Page } from "../navigation";

const DEFAULT_PLATFORMS: PublishPlatform[] = [
  "bilibili",
  "douyin",
  "xhs",
  "channels",
];

type EpisodeFilter =
  | "all"
  | "planned"
  | "awaiting"
  | "scheduled"
  | "bad"
  | "published";

function classifyEpisode(ep: LegacyPublishEpisode): {
  state: string;
  label: string;
  bucket: Exclude<EpisodeFilter, "all">;
} {
  const active = ep.tasks.filter((t) => t.state !== "skipped");
  const states = active.map((t) => t.state);
  if (states.some((s) => s === "failed" || s === "not_logged_in")) {
    const count = states.filter((s) => s === "failed" || s === "not_logged_in").length;
    return { state: "failed", label: `${count} 家异常`, bucket: "bad" };
  }
  if (states.some((s) => s === "awaiting_user" || s === "filled")) {
    const count = states.filter((s) => s === "awaiting_user" || s === "filled").length;
    return { state: "awaiting_user", label: `${count} 家等你点发布`, bucket: "awaiting" };
  }
  if (active.length > 0 && states.every((s) => s === "published")) {
    return { state: "published", label: "全部已发布", bucket: "published" };
  }
  if (states.some((s) => s === "scheduled")) {
    return { state: "scheduled", label: "已定时", bucket: "scheduled" };
  }
  if (states.some((s) => s === "published")) {
    return { state: "published", label: "部分已发布", bucket: "published" };
  }
  return { state: "planned", label: "待开跑", bucket: "planned" };
}

function defaultDateTime(dateOnly?: string): string {
  if (dateOnly && /^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    return `${dateOnly}T18:00`;
  }
  return "";
}

function computeNextAutoTitle(episodes: LegacyPublishEpisode[]): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const prefix = `${y}-${m}-${d}`;
  const seqRe = new RegExp(`^${prefix}\\s*#(\\d+)$`);
  let maxSeq = 0;
  let todayCount = 0;
  for (const ep of episodes) {
    const match = seqRe.exec((ep.name || "").trim());
    if (match) maxSeq = Math.max(maxSeq, Number.parseInt(match[1]!, 10));
    if ((ep.createdAt || "").startsWith(prefix) || (ep.id || "").startsWith(prefix)) {
      todayCount += 1;
    }
  }
  const next = Math.max(maxSeq, todayCount) + 1;
  return `${prefix} #${String(next).padStart(2, "0")}`;
}

function CreatePublishWizard({
  initialTab = "form",
  initialScheduleDate = "",
  defaultAutoTitle,
  demo = false,
  onClose,
  onCreated,
}: {
  initialTab?: "library" | "form";
  initialScheduleDate?: string;
  defaultAutoTitle: string;
  demo?: boolean;
  onClose: () => void;
  onCreated: (message: string, openEpisodeId?: string) => Promise<void> | void;
}) {
  const { current } = usePersona();
  const [tab, setTab] = useState<"library" | "form">(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Library tab state
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libLoading, setLibLoading] = useState(false);
  const [libQuery, setLibQuery] = useState("");
  const [selectedLibId, setSelectedLibId] = useState<number | null>(null);
  const [libSchedule, setLibSchedule] = useState(() =>
    defaultDateTime(initialScheduleDate),
  );
  const [libPlatforms, setLibPlatforms] =
    useState<PublishPlatform[]>(DEFAULT_PLATFORMS);

  // Form tab state: minimal! Only optional title (auto YYYY-MM-DD #NN) + target platforms.
  const [title, setTitle] = useState("");
  const [platforms, setPlatforms] =
    useState<PublishPlatform[]>(DEFAULT_PLATFORMS);

  useEffect(() => {
    if (tab !== "library" || !current) return;
    let active = true;
    setLibLoading(true);
    api
      .library(current.id)
      .then((res) => {
        if (!active) return;
        const rows = res.items.filter((item) => item.status !== "archived");
        setLibraryItems(rows);
        if (rows.length && selectedLibId === null) {
          const first = rows.find((r) => !r.episodeId) ?? rows[0]!;
          setSelectedLibId(first.id);
          if (first.targetPlatforms.length) {
            setLibPlatforms(first.targetPlatforms);
          }
        }
      })
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLibLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, current?.id]);

  const filteredLib = useMemo(() => {
    const q = libQuery.trim().toLowerCase();
    if (!q) return libraryItems;
    return libraryItems.filter((item) =>
      [item.title, item.angle, item.tags.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [libraryItems, libQuery]);

  const toggleIn = (
    list: PublishPlatform[],
    setter: (next: PublishPlatform[]) => void,
    platform: PublishPlatform,
  ) => {
    setter(
      list.includes(platform)
        ? list.filter((item) => item !== platform)
        : [...list, platform],
    );
  };

  const runLibraryCreate = async () => {
    if (!current || !selectedLibId) {
      setError("请先选择一条内容库稿件");
      return;
    }
    if (!libPlatforms.length) {
      setError("请至少选择一个目标平台");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.libraryPublishPackage(current.id, selectedLibId, {
        mode: "create",
        platforms: libPlatforms,
        schedule: libSchedule || null,
        writeFiles: !demo,
      });
      const epId = result.episode?.id;
      await onCreated(
        result.existed
          ? "已打开该稿件关联的发布任务"
          : "已创建发布任务，接下来上传视频与封面即可发布",
        epId,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runFormCreate = async () => {
    if (!platforms.length) {
      setError("请至少选择一个目标平台");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const resolvedTitle = title.trim() || defaultAutoTitle;
      const result = await api.publishCreatePackage({
        mode: "create",
        title: resolvedTitle,
        platforms,
        schedule: defaultDateTime(initialScheduleDate) || null,
        writeFiles: !demo,
      });
      await onCreated("已创建发布任务，请在上传台配置视频、封面与文案", result.episode?.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel wide title="新建发布" onClose={() => !busy && onClose()}>
      <div className="ops-wizard-tabs">
        <FilterTabs
          value={tab}
          onChange={(next) => {
            setTab(next as typeof tab);
            setError("");
          }}
          items={[
            { id: "form", label: "新建作品" },
            { id: "library", label: "从内容库转入" },
          ]}
        />
      </div>

      <Notice message={error} error onClose={() => setError("")} />

      {tab === "form" ? (
        <form
          style={{ display: "grid", gap: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            void runFormCreate();
          }}
        >
          <label className="ops-field">
            <span className="ops-field-label">作品标题（可选，留空自动按日期编号）</span>
            <input
              autoFocus
              className="ops-form-input"
              placeholder={`留空默认：${defaultAutoTitle}`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <div className="ops-field">
            <span className="ops-field-label">
              发布平台（已选 {platforms.length} 个）
              <RequiredMark />
            </span>
            <div className="ops-chip-group">
              {PUBLISH_PLATFORMS.map((p) => (
                <PlatformChip
                  key={p}
                  platform={p}
                  selected={platforms.includes(p)}
                  onToggle={() => toggleIn(platforms, setPlatforms, p)}
                />
              ))}
            </div>
          </div>

          <div className="ui-form-footer">
            <span className="ops-field-hint" style={{ marginRight: "auto" }}>
              视频、封面、文案与定时均在上传台详情页配置
            </span>
            <Button type="button" disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !platforms.length}
            >
              {busy ? "创建中…" : "创建并进入上传台"}
            </Button>
          </div>
        </form>
      ) : null}

      {tab === "library" ? (
        <div style={{ display: "grid", gap: 14 }}>
          {!current ? (
            <p className="ops-field-hint">请先在左下角选择或创建一个创作画像。</p>
          ) : (
            <>
              <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                <span className="ops-field-label">
                  选择稿件（{current.name}）
                  <RequiredMark />
                </span>
                <SearchBox
                  value={libQuery}
                  onChange={setLibQuery}
                  placeholder="搜索稿件标题或标签"
                />
              </div>
              {libLoading ? (
                <p className="ops-field-hint">正在加载内容库…</p>
              ) : filteredLib.length ? (
                <div className="ops-wizard-lib-list">
                  {filteredLib.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className={`ops-wizard-lib-item${selectedLibId === item.id ? " is-selected" : ""}`}
                      onClick={() => {
                        setSelectedLibId(item.id);
                        if (item.targetPlatforms.length) {
                          setLibPlatforms(item.targetPlatforms);
                        }
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <strong>{item.title || `未命名内容 #${item.id}`}</strong>
                        <small>
                          {stageLabel(item.status)} ·{" "}
                          {item.body ? `${item.body.length} 字正文` : "暂无正文"}
                          {item.tags.length ? ` · ${item.tags.slice(0, 3).join(" / ")}` : ""}
                        </small>
                      </div>
                      {item.episodeId ? (
                        <StatusChip state="published" label="已关联" />
                      ) : (
                        <StatusChip state="planned" label="未发布" />
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="ops-inline-empty">
                  <LightbulbIcon size={22} />
                  <span>内容库里还没有匹配的稿件，先去「内容库」保存或写一篇吧。</span>
                </div>
              )}

              <div className="ops-field">
                <span className="ops-field-label">
                  发布平台
                  <RequiredMark />
                </span>
                <div className="ops-chip-group">
                  {PUBLISH_PLATFORMS.map((p) => (
                    <PlatformChip
                      key={p}
                      platform={p}
                      selected={libPlatforms.includes(p)}
                      onToggle={() => toggleIn(libPlatforms, setLibPlatforms, p)}
                    />
                  ))}
                </div>
              </div>

              <label className="ops-field" style={{ maxWidth: 280 }}>
                <span className="ops-field-label">定时发布（可选）</span>
                <input
                  className="ops-form-input"
                  type="datetime-local"
                  value={libSchedule}
                  onChange={(e) => setLibSchedule(e.target.value)}
                />
              </label>

              <div className="ui-form-footer">
                <Button disabled={busy} onClick={onClose}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  disabled={busy || !selectedLibId || !libPlatforms.length}
                  onClick={() => void runLibraryCreate()}
                >
                  {busy ? "创建中…" : "转入上传台"}
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </Panel>
  );
}

function RunEpisodeModal({
  episode,
  onClose,
  onConfirm,
  busy,
}: {
  episode: LegacyPublishEpisode;
  onClose: () => void;
  onConfirm: (opts: { only: string[] | null; force: boolean; now: boolean }) => void;
  busy: boolean;
}) {
  const candidates = episode.tasks
    .filter((t) => t.state !== "skipped")
    .map((t) => t.platform);
  const [selected, setSelected] = useState<string[]>(candidates);
  const [force, setForce] = useState(false);
  const [now, setNow] = useState(false);

  const toggle = (p: string) =>
    setSelected((prev) =>
      prev.includes(p) ? prev.filter((item) => item !== p) : [...prev, p],
    );

  return (
    <Panel title={`开始发布 · ${episode.name}`} onClose={onClose}>
      <div style={{ display: "grid", gap: 14 }}>
        <div className="ops-field">
          <span className="ops-field-label">
            选择本轮自动填表的平台（已选 {selected.length}/{candidates.length}）
          </span>
          <div className="ops-chip-group">
            {candidates.map((p) => (
              <PlatformChip
                key={p}
                platform={p}
                selected={selected.includes(p)}
                onToggle={() => toggle(p)}
              />
            ))}
          </div>
        </div>
        <div style={{ display: "grid", gap: 10 }}>
          <AppleSwitch
            checked={force}
            onChange={setForce}
            label="忽略已填写/失败状态重跑（force）"
          />
          <AppleSwitch
            checked={now}
            onChange={setNow}
            label="立即发布，忽略定时（now）"
          />
        </div>
        <div className="ui-form-footer">
          <Button onClick={onClose}>取消</Button>
          <Button
            variant="primary"
            disabled={busy || !selected.length || !episode.dir}
            onClick={() =>
              onConfirm({
                only: selected.length === candidates.length ? null : selected,
                force,
                now,
              })
            }
          >
            <PlayIcon size={14} /> {busy ? "执行中…" : "确认开始填写"}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

export function OperationsArchivePage({
  health: appHealth,
  onNavigate,
  autoOpenCreate = false,
  initialScheduleDate = "",
}: {
  health: Health | null;
  onNavigate: (page: Page) => void;
  autoOpenCreate?: boolean;
  initialScheduleDate?: string;
}) {
  const navigate = useNavigate();
  const [episodes, setEpisodes] = useState<LegacyPublishEpisode[] | null>(null);
  const [sysHealth, setSysHealth] =
    useState<LegacyPublishBoard["health"] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<EpisodeFilter>("all");
  const [query, setQuery] = useState("");
  const [wizardOpen, setWizardOpen] = useState(autoOpenCreate);
  const [wizardTab, setWizardTab] = useState<"library" | "form">("form");
  const [runTarget, setRunTarget] = useState<LegacyPublishEpisode | null>(null);
  const [validation, setValidation] = useState<{
    episode: LegacyPublishEpisode;
    result: PublishValidateResult;
  } | null>(null);

  const demo = Boolean(appHealth?.demo);

  useEffect(() => {
    if (autoOpenCreate) {
      setWizardTab("form");
      setWizardOpen(true);
    }
  }, [autoOpenCreate, initialScheduleDate]);

  const load = useCallback(async () => {
    setError("");
    try {
      const [overview, system] = await Promise.all([
        api.publishLegacyOverview(),
        api.publishLegacySystem().catch(() => null),
      ]);
      setEpisodes(overview.episodes);
      if (system) setSysHealth(system.health);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const map: Record<EpisodeFilter, number> = {
      all: episodes?.length ?? 0,
      planned: 0,
      awaiting: 0,
      scheduled: 0,
      bad: 0,
      published: 0,
    };
    for (const ep of episodes ?? []) {
      map[classifyEpisode(ep).bucket] += 1;
    }
    return map;
  }, [episodes]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (episodes ?? []).filter((ep) => {
      if (filter !== "all" && classifyEpisode(ep).bucket !== filter) {
        return false;
      }
      if (!q) return true;
      return [ep.name, ep.nick, ep.id, ep.dir, ep.episode ? `第${ep.episode}期` : ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [episodes, filter, query]);

  const openWizard = (tab: "library" | "form") => {
    setWizardTab(tab);
    setWizardOpen(true);
  };

  const closeWizard = () => {
    setWizardOpen(false);
    if (autoOpenCreate || initialScheduleDate) {
      navigate("/publishing", { replace: true });
    }
  };

  const runScan = async () => {
    setBusyId("scan");
    setError("");
    setNotice("");
    try {
      const result = await api.publishPlan();
      await load();
      setNotice(
        result.planned.length
          ? `已扫描登记 ${result.planned.length} 个新工程：${result.planned.join("、")}`
          : "未发现新的待登记未来排期工程。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyId(null);
    }
  };

  const runDoctor = async () => {
    setBusyId("doctor");
    setError("");
    setNotice("");
    try {
      const res = await api.publishDoctor();
      await load();
      const entries = Object.entries(res);
      const ok = entries.filter(([, v]) => v.ok).length;
      setNotice(`登录体检完成：${ok}/${entries.length} 个平台正常。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyId(null);
    }
  };

  const runValidate = async (ep: LegacyPublishEpisode) => {
    setBusyId(`val:${ep.id}`);
    setError("");
    try {
      const result = await api.publishValidateEpisode(ep.id);
      setValidation({ episode: ep, result });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyId(null);
    }
  };

  const runSync = async (ep: LegacyPublishEpisode) => {
    setBusyId(`sync:${ep.id}`);
    setError("");
    setNotice("");
    try {
      const res = await api.publishSyncEpisode(ep.id);
      await load();
      setNotice(
        res.changed
          ? `「${ep.nick}」已更新链接与状态。`
          : `「${ep.nick}」状态暂无变化。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyId(null);
    }
  };

  const removeEpisode = async (ep: LegacyPublishEpisode) => {
    if (
      !window.confirm(
        `确认删除期数「${ep.name}」？\n仅删除数据库记录（不删除本地工程目录与文件），内容库关联会自动解除。`,
      )
    )
      return;
    setBusyId(`del:${ep.id}`);
    setError("");
    setNotice("");
    try {
      await api.deletePublishEpisode(ep.id);
      await load();
      setNotice(`已删除期数「${ep.nick}」。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyId(null);
    }
  };

  const confirmRun = async (opts: {
    only: string[] | null;
    force: boolean;
    now: boolean;
  }) => {
    if (!runTarget) return;
    setBusyId(`run:${runTarget.id}`);
    setError("");
    setNotice("");
    try {
      const res = await api.publishRun(runTarget.dir, opts);
      setRunTarget(null);
      await load();
      setNotice(
        res.started.length
          ? `「${runTarget.nick}」已开始处理：${res.started.join("、")}`
          : `「${runTarget.nick}」处理完成。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyId(null);
    }
  };

  const openEpisode = (id: string) =>
    navigate(`/publishing?view=${encodeURIComponent(`#/ep/${id}`)}`);

  return (
    <div className="ops-page">
      <ReadinessStrip
        health={sysHealth}
        demo={demo}
        onNavigate={onNavigate}
        onDoctor={() => void runDoctor()}
        doctorBusy={busyId === "doctor"}
      />

      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />

      <div className="ops-toolbar">
        <div className="ops-toolbar-left">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="搜索期数、标题、目录"
          />
          <FilterTabs
            value={filter}
            onChange={(next) => setFilter(next as EpisodeFilter)}
            items={[
              { id: "all", label: "全部", count: counts.all },
              { id: "planned", label: "待开跑", count: counts.planned },
              { id: "awaiting", label: "等你点发布", count: counts.awaiting },
              { id: "scheduled", label: "已定时", count: counts.scheduled },
              { id: "bad", label: "异常", count: counts.bad },
              { id: "published", label: "已发布", count: counts.published },
            ]}
          />
        </div>
        <div className="ops-toolbar-right">
          {!demo ? (
            <Button
              size="sm"
              disabled={busyId !== null}
              onClick={() => void runScan()}
            >
              <FolderOpenIcon size={14} />
              {busyId === "scan" ? "扫描中…" : "扫描新计划"}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            disabled={busyId !== null}
            onClick={() => void load()}
          >
            <ArrowsClockwiseIcon size={14} />
            刷新
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => openWizard("form")}
          >
            <PlusIcon size={14} weight="bold" />
            新建发布
          </Button>
        </div>
      </div>

      {episodes === null && !error ? (
        <div className="ops-panel ops-empty-hero">
          <p>正在加载发布中心…</p>
        </div>
      ) : !episodes?.length ? (
        <div className="ops-panel ops-empty-hero">
          <div className="ops-empty-icon">
            <PaperPlaneTiltIcon size={28} weight="duotone" />
          </div>
          <h3>还没有发布工程</h3>
          <p>
            发布工程包含多平台文案（<code>发布素材.md</code> /{" "}
            <code>publish.json</code>）、成片与封面。开跑时由本机专用 Chrome
            分批自动填写，国内平台永远停在「等你点发布」。
          </p>
          <div className="ops-empty-actions">
            <Button variant="primary" onClick={() => openWizard("form")}>
              <PlusIcon size={15} weight="bold" />
              新建发布
            </Button>
            <Button onClick={() => openWizard("library")}>
              <LightbulbIcon size={15} />
              从内容库转入
            </Button>
          </div>
        </div>
      ) : !filtered.length ? (
        <div className="ops-panel ops-empty-hero">
          <h3>没有匹配的发布工程</h3>
          <p>换一个关键词或切换状态筛选试试。</p>
          <Button
            size="sm"
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            重置筛选
          </Button>
        </div>
      ) : (
        <div className="ops-wall">
          {filtered.map((episode) => {
            const cls = classifyEpisode(episode);
            const activeTasks = episode.tasks.filter(
              (t) => t.state !== "skipped",
            );
            const published = activeTasks.filter(
              (t) => t.state === "published",
            ).length;
            const hasSyncable = activeTasks.some((t) =>
              ["awaiting_user", "filled", "scheduled"].includes(t.state),
            );
            return (
              <article
                className="ops-panel ops-poster is-clickable"
                key={episode.id}
                onClick={() => openEpisode(episode.id)}
              >
                <a
                  className="ops-poster-cover"
                  href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openEpisode(episode.id);
                  }}
                >
                  {episode.covers.length ? (
                    <img
                      className="ops-poster-img"
                      src={coverUrl(episode)}
                      alt={episode.name}
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.style.display = "none";
                        const fb = event.currentTarget.nextElementSibling as HTMLElement | null;
                        if (fb) fb.style.display = "flex";
                      }}
                    />
                  ) : null}
                  <div
                    className="ops-poster-fallback"
                    style={episode.covers.length ? { display: "none" } : undefined}
                  >
                    <small>{episode.id}</small>
                    <strong>{episode.nick}</strong>
                  </div>
                  <span className="ops-poster-badge">
                    <StatusChip state={cls.state} label={cls.label} />
                  </span>
                  {episode.episode ? (
                    <span className="ops-poster-ep">
                      第 {episode.episode} 期
                    </span>
                  ) : null}
                </a>

                <div className="ops-poster-body">
                  <div className="ops-poster-meta">
                    <span>
                      {when(
                        episode.publishAt ||
                          episode.schedule ||
                          episode.createdAt,
                      ) || "未设定时"}
                    </span>
                    <span className="ops-pill is-plain">
                      {episode.views > 1
                        ? `${fmt(episode.views)} 播放`
                        : `${published}/${activeTasks.length} 已发`}
                    </span>
                  </div>
                  <a
                    className="ops-poster-title"
                    href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
                    title={episode.name}
                    onClick={(event) => {
                      event.preventDefault();
                      openEpisode(episode.id);
                    }}
                  >
                    {episode.name}
                  </a>
                  <div className="ops-poster-logos">
                    {activeTasks.map((task) => {
                      const dotCls =
                        task.state === "published"
                          ? "is-on"
                          : task.state === "awaiting_user" ||
                              task.state === "filled"
                            ? "is-warn"
                            : task.state === "failed" ||
                                task.state === "not_logged_in"
                              ? "is-bad"
                              : "";
                      return (
                        <span
                          key={task.platform}
                          className={`ops-poster-logo-wrap ${dotCls}`}
                          data-tip={`${task.name} · ${task.stateCn}${task.detail ? `\n${task.detail}` : ""}`}
                        >
                          <LegacyLogo platform={task.platform} size={19} />
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div
                  className="ops-poster-foot"
                  onClick={(event) => event.stopPropagation()}
                >
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId !== null}
                    onClick={() => void runValidate(episode)}
                  >
                    <ShieldCheckIcon size={14} />
                    {busyId === `val:${episode.id}` ? "校验中…" : "校验"}
                  </Button>
                  {cls.bucket !== "published" ? (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={demo || !episode.dir || busyId !== null}
                      title={
                        demo
                          ? "演示模式不执行真实上传"
                          : !episode.dir
                            ? "未绑定本地工程目录，无法开跑"
                            : "打开专用 Chrome 分批填写"
                      }
                      onClick={() => setRunTarget(episode)}
                    >
                      <PlayIcon size={13} />
                      开跑
                    </Button>
                  ) : null}
                  {hasSyncable && !demo ? (
                    <Button
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => void runSync(episode)}
                    >
                      {busyId === `sync:${episode.id}` ? "同步中…" : "同步"}
                    </Button>
                  ) : null}
                  <span className="ops-foot-spacer" />
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`删除期数 ${episode.nick}`}
                    title="删除期数记录（保留本地文件）"
                    disabled={busyId !== null}
                    onClick={() => void removeEpisode(episode)}
                  >
                    <TrashIcon size={13} />
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {wizardOpen ? (
        <CreatePublishWizard
          initialTab={wizardTab}
          initialScheduleDate={initialScheduleDate}
          defaultAutoTitle={computeNextAutoTitle(episodes ?? [])}
          demo={demo}
          onClose={closeWizard}
          onCreated={async (message, openId) => {
            closeWizard();
            setNotice(message);
            await load();
            if (openId) openEpisode(openId);
          }}
        />
      ) : null}

      {runTarget ? (
        <RunEpisodeModal
          episode={runTarget}
          busy={busyId === `run:${runTarget.id}`}
          onClose={() => setRunTarget(null)}
          onConfirm={(opts) => void confirmRun(opts)}
        />
      ) : null}

      {validation ? (
        <Panel
          title={`发布校验 · ${validation.episode.name}`}
          onClose={() => setValidation(null)}
        >
          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <StatusChip
                state={validation.result.ok ? "ok" : "failed"}
                label={
                  validation.result.ok
                    ? validation.result.warnings.length
                      ? `校验通过（${validation.result.warnings.length} 条提醒）`
                      : "校验完全通过"
                    : `未通过（${validation.result.errors.length} 个错误）`
                }
              />
            </div>
            <pre className="ops-code-box">{validation.result.text}</pre>
            <div className="ui-form-footer">
              <Button
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(validation.result.text)
                    .catch(() => undefined);
                }}
              >
                <CopyIcon size={14} /> 复制结果
              </Button>
              <Button variant="primary" onClick={() => setValidation(null)}>
                <CheckCircleIcon size={14} /> 关闭
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
