import { useEffect, useState } from "react";
import { api, type PublishArchiveNotesView } from "../api";
import { Button } from "./ui";

interface PlatformDraft {
  title: string;
  body: string;
  tags: string;
}

interface FormState {
  series: string;
  episode: string;
  notes: string;
  platforms: PlatformDraft[];
}

function buildForm(view: PublishArchiveNotesView): FormState {
  return {
    series: view.series,
    episode: view.episode == null ? "" : String(view.episode),
    notes: view.notes,
    platforms: view.platforms.map((platform) => ({
      title: platform.edits.title ?? platform.original.title,
      body: platform.edits.body ?? platform.original.body,
      tags: platform.edits.tags ?? platform.original.tags,
    })),
  };
}

export function ArchiveNotesPanel({ episodeId }: { episodeId: string }) {
  const [data, setData] = useState<PublishArchiveNotesView | null>(null);
  const [baseline, setBaseline] = useState<FormState | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [resetting, setResetting] = useState<Set<number>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .publishArchiveNotes(episodeId)
      .then((view) => {
        if (!active) return;
        const initial = buildForm(view);
        setData(view);
        setBaseline(initial);
        setForm(initial);
        setResetting(new Set());
        setStatus("");
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, [episodeId]);

  if (!data || !form || !baseline) return null;

  const metaLabel = [
    data.series,
    data.episode == null ? "" : `第 ${data.episode} 期`,
  ]
    .filter(Boolean)
    .join(" · ");

  const resetPlatform = (index: number) => {
    const target = data.platforms[index];
    if (!target) return;
    setForm((prev) => {
      if (!prev) return prev;
      const platforms = [...prev.platforms];
      platforms[index] = { ...target.original };
      return { ...prev, platforms };
    });
    setResetting((prev) => new Set(prev).add(index));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const changes: Record<string, unknown> = {};
    if (form.series !== baseline.series) changes.series = form.series;
    if (form.notes !== baseline.notes) changes.notes = form.notes;
    if (form.episode !== baseline.episode) {
      changes.episode =
        form.episode.trim() === "" ? null : Number(form.episode.trim());
    }
    const platformChanges: Record<
      string,
      Record<string, string | null>
    > = {};
    data.platforms.forEach((platform, index) => {
      const cur = form.platforms[index];
      const base = baseline.platforms[index];
      if (!cur || !base) return;
      const isReset = resetting.has(index);
      const patch: Record<string, string | null> = {};
      for (const field of ["title", "body", "tags"] as const) {
        if (isReset && cur[field] === platform.original[field]) {
          patch[field] = null;
        } else if (cur[field] !== base[field] || isReset) {
          patch[field] = cur[field];
        }
      }
      if (Object.keys(patch).length) {
        platformChanges[platform.id] = patch;
      }
    });
    if (Object.keys(platformChanges).length) {
      changes.platforms = platformChanges;
    }
    if (!Object.keys(changes).length) {
      setStatus("没有修改");
      return;
    }
    setSaving(true);
    setStatus("");
    try {
      const saved = await api.savePublishArchiveNotes(
        episodeId,
        data.revision,
        changes,
      );
      const nextForm = buildForm(saved);
      setData(saved);
      setBaseline(nextForm);
      setForm(nextForm);
      setResetting(new Set());
      setStatus("已保存本地档案备注");
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ops-panel">
      <div className="ops-panel-head" style={{ marginBottom: open ? 12 : 0 }}>
        <div>
          <h3>本地审核备注与档案修订</h3>
          <p>
            {metaLabel ? `${metaLabel} · ` : ""}
            仅更新本地数据库，不修改工程目录或已发布平台作品。
          </p>
        </div>
        <Button size="sm" onClick={() => setOpen((v) => !v)}>
          {open ? "收起编辑" : "展开编辑"}
        </Button>
      </div>
      {open ? (
        <form
          style={{ display: "grid", gap: 14 }}
          onSubmit={(event) => void submit(event)}
        >
          <div className="ops-grid-2">
            <label className="ops-field">
              <span className="ops-field-label">视频系列（可选）</span>
              <input
                className="ops-form-input"
                name="series"
                maxLength={120}
                disabled={saving}
                value={form.series}
                onChange={(event) =>
                  setForm((prev) =>
                    prev ? { ...prev, series: event.target.value } : prev,
                  )
                }
              />
            </label>
            <label className="ops-field">
              <span className="ops-field-label">期数（可选）</span>
              <input
                className="ops-form-input"
                name="episode"
                type="number"
                min={1}
                step={1}
                disabled={saving}
                value={form.episode}
                onChange={(event) =>
                  setForm((prev) =>
                    prev ? { ...prev, episode: event.target.value } : prev,
                  )
                }
              />
            </label>
          </div>
          <label className="ops-field">
            <span className="ops-field-label">审核 / 复盘备注</span>
            <textarea
              className="ops-form-textarea"
              name="notes"
              maxLength={3000}
              disabled={saving}
              value={form.notes}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, notes: event.target.value } : prev,
                )
              }
            />
          </label>
          {data.platforms.map((platform, index) => {
            const item = form.platforms[index]!;
            return (
              <fieldset
                key={platform.id}
                className="ops-notes-fieldset"
                disabled={saving}
              >
                <legend>{platform.name}</legend>
                <label className="ops-field">
                  <span className="ops-field-label">标题</span>
                  <input
                    className="ops-form-input"
                    maxLength={200}
                    value={item.title}
                    onChange={(event) =>
                      setForm((prev) => {
                        if (!prev) return prev;
                        const platforms = [...prev.platforms];
                        platforms[index] = {
                          ...platforms[index]!,
                          title: event.target.value,
                        };
                        return { ...prev, platforms };
                      })
                    }
                  />
                </label>
                <label className="ops-field">
                  <span className="ops-field-label">正文</span>
                  <textarea
                    className="ops-form-textarea"
                    maxLength={3000}
                    value={item.body}
                    onChange={(event) =>
                      setForm((prev) => {
                        if (!prev) return prev;
                        const platforms = [...prev.platforms];
                        platforms[index] = {
                          ...platforms[index]!,
                          body: event.target.value,
                        };
                        return { ...prev, platforms };
                      })
                    }
                  />
                </label>
                <label className="ops-field">
                  <span className="ops-field-label">标签</span>
                  <input
                    className="ops-form-input"
                    maxLength={300}
                    value={item.tags}
                    onChange={(event) =>
                      setForm((prev) => {
                        if (!prev) return prev;
                        const platforms = [...prev.platforms];
                        platforms[index] = {
                          ...platforms[index]!,
                          tags: event.target.value,
                        };
                        return { ...prev, platforms };
                      })
                    }
                  />
                </label>
                <div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => resetPlatform(index)}
                  >
                    恢复原文案
                  </Button>
                </div>
              </fieldset>
            );
          })}
          <div className="row wrap">
            <Button type="submit" size="sm" variant="primary" disabled={saving}>
              {saving ? "保存中…" : "保存本地档案"}
            </Button>
            {status ? (
              <span role="status" className="ops-field-hint">
                {status}
              </span>
            ) : null}
          </div>
        </form>
      ) : null}
    </section>
  );
}
