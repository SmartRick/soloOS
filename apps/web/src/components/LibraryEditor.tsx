import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  PUBLISH_PLATFORMS,
  PUBLISH_PLATFORM_LABELS,
  type LibraryFolder,
  type LibraryItem,
  type LibraryProposal,
  type LibraryStatus,
  type LibraryVersion,
  type PublishPlatform,
} from "@maitian/shared";
import {
  CheckCircleIcon,
  ClockIcon,
  WarningCircleIcon,
  ArrowCounterClockwiseIcon,
  SparkleIcon,
  PaperPlaneTiltIcon,
  CopyIcon,
  ArrowSquareOutIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import {
  api,
  type LibraryPublishEpisodeRef,
  type LibraryPublishPackageResponse,
  type LibraryPublishTaskRef,
} from "../api";
import { usePersona } from "../state/persona";
import { Button, Field, Input, Select, Textarea, PLATFORM_LABELS } from "./ui";
import { FieldGroup } from "./ui/field";
import { Panel, Notice } from "./WorkspaceUi";
import { Cover } from "./Cover";
import { ProposalDiff } from "./ProposalDiff";
import { MarkdownEditor } from "./MarkdownEditor";
import { PlatformChip } from "./PublishUi";

export const LIBRARY_STAGES = [
  { id: "saved", label: "待整理" },
  { id: "scripting", label: "创作中" },
  { id: "used", label: "已完成" },
] as const;

export type LibraryStage = (typeof LIBRARY_STAGES)[number]["id"];

export function stageLabel(status: string) {
  return status === "archived"
    ? "已归档"
    : (LIBRARY_STAGES.find((item) => item.id === status)?.label ?? "待整理");
}

type FormState = {
  title: string;
  angle: string;
  body: string;
  notes: string;
  tags: string;
  targetPlatforms: PublishPlatform[];
  status: LibraryStatus;
  platform: string;
  folderId: string;
};

function formOf(item?: LibraryItem): FormState {
  return {
    title: item?.title ?? "",
    angle: item?.angle ?? "",
    body: item?.body ?? "",
    notes: item?.notes ?? "",
    tags: item?.tags.join("、") ?? "",
    targetPlatforms: item?.targetPlatforms ?? [],
    status: item?.status ?? "saved",
    platform: item?.platform ?? "",
    folderId: item?.folderId ? String(item.folderId) : "",
  };
}

const PUBLISH_TASK_STATE_LABEL: Record<string, string> = {
  planned: "待填写",
  pending: "待处理",
  running: "填写中",
  filled: "已填写",
  awaiting_user: "待点发布",
  scheduled: "已定时",
  published: "已发布",
  failed: "失败",
  not_logged_in: "未登录",
  skipped: "已跳过",
};

type SaveState = "idle" | "saving" | "saved" | "error" | "conflict";

export function LibraryEditor({
  item: initial,
  folders,
  defaultFolderId,
  onClose,
  onSaved,
}: {
  item?: LibraryItem;
  folders: LibraryFolder[];
  defaultFolderId?: number | null;
  onClose: () => void;
  onSaved: (value: LibraryItem) => void;
}) {
  const navigate = useNavigate();
  const { current } = usePersona();
  const [item, setItem] = useState<LibraryItem | undefined>(initial);
  const [form, setForm] = useState<FormState>(() => {
    const value = formOf(initial);
    if (!initial && defaultFolderId)
      value.folderId = String(defaultFolderId);
    return value;
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [versions, setVersions] = useState<LibraryVersion[] | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<"body" | "notes">("body");
  const [proposals, setProposals] = useState<LibraryProposal[] | null>(null);
  const [proposalBusy, setProposalBusy] = useState<number | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishStatus, setPublishStatus] = useState<{
    linked: boolean;
    episode: LibraryPublishEpisodeRef | null;
    tasks: LibraryPublishTaskRef[];
  } | null>(null);
  const [publishPreview, setPublishPreview] =
    useState<LibraryPublishPackageResponse | null>(null);
  const [pkgSchedule, setPkgSchedule] = useState("");
  const formRef = useRef(form);
  const itemRef = useRef(item);
  const revisionRef = useRef(item?.revision ?? 0);
  const signatureRef = useRef("");
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const dirtyRef = useRef(false);
  formRef.current = form;
  itemRef.current = item;

  const payloadOf = useCallback((value: FormState) => {
    return {
      title: value.title.trim(),
      angle: value.angle.trim(),
      body: value.body,
      notes: value.notes,
      tags: value.tags
        .split(/[、,，\n]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
      targetPlatforms: value.targetPlatforms,
      status: value.status,
      platform: value.platform || null,
      folderId: value.folderId ? Number(value.folderId) : null,
    };
  }, []);

  useEffect(() => {
    signatureRef.current = JSON.stringify(payloadOf(formOf(initial)));
    // Only the initial item resets the signature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.id]);

  useEffect(() => {
    const dirty = JSON.stringify(payloadOf(form)) !== signatureRef.current;
    dirtyRef.current = dirty;
    if (!item || !dirty) return;
    const timer = window.setTimeout(() => void flush(), 900);
    return () => window.clearTimeout(timer);
    // flush intentionally reads the latest refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, item?.id, payloadOf]);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);

  useEffect(() => {
    if (!item) {
      setProposals(null);
      setPublishStatus(null);
      setPublishPreview(null);
      return;
    }
    let active = true;
    api
      .libraryItemProposals(item.personaId, item.id, "pending")
      .then((result) => {
        if (active) setProposals(result.items);
      })
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      });
    api
      .libraryPublishStatus(item.personaId, item.id)
      .then((result) => {
        if (active) setPublishStatus(result);
      })
      .catch(() => {
        if (active) setPublishStatus(null);
      });
    return () => {
      active = false;
    };
  }, [item?.id]);

  const flush = async (): Promise<boolean> => {
    const active = itemRef.current;
    if (!active) return false;
    const payload = payloadOf(formRef.current);
    const signature = JSON.stringify(payload);
    if (signature === signatureRef.current) {
      dirtyRef.current = false;
      return true;
    }
    if (!payload.title) {
      setSaveState("error");
      setError("标题不能为空");
      return false;
    }
    if (savingRef.current) {
      pendingRef.current = true;
      return false;
    }
    savingRef.current = true;
    setSaveState("saving");
    setError("");
    try {
      const saved = await api.updateLibrary(active.personaId, active.id, {
        ...payload,
        expectedRevision: revisionRef.current,
      });
      revisionRef.current = saved.revision;
      signatureRef.current = signature;
      setItem(saved);
      itemRef.current = saved;
      setSavedAt(
        new Intl.DateTimeFormat("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date()),
      );
      dirtyRef.current = JSON.stringify(payloadOf(formRef.current)) !== signature;
      setSaveState("saved");
      onSaved(saved);
      return true;
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      if (status === 409) {
        setSaveState("conflict");
        setError(
          "这条内容已在别处更新，当前修改没有覆盖服务器版本。请关闭后重新打开，或点“载入最新版本”。",
        );
      } else {
        setSaveState("error");
        setError(reason instanceof Error ? reason.message : String(reason));
      }
      return false;
    } finally {
      savingRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        void flush();
      }
    }
  };

  const set = <K extends keyof FormState>(name: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const activePersonaId = item?.personaId ?? current?.id ?? "";
  const uploadImage = useMemo(() => {
    if (!activePersonaId) return undefined;
    return async (dataUrl: string, name: string) => {
      const saved = await api.uploadLibraryAttachment(activePersonaId, {
        dataUrl,
        name,
      });
      return { url: saved.url, name: saved.name };
    };
  }, [activePersonaId]);

  const toggleTargetPlatform = (platform: PublishPlatform) => {
    setForm((prev) => {
      const exists = prev.targetPlatforms.includes(platform);
      return {
        ...prev,
        targetPlatforms: exists
          ? prev.targetPlatforms.filter((entry) => entry !== platform)
          : [...prev.targetPlatforms, platform],
      };
    });
  };

  const refreshPublishStatus = async () => {
    const active = itemRef.current;
    if (!active) return;
    setPublishBusy(true);
    try {
      const result = await api.libraryPublishStatus(active.personaId, active.id);
      setPublishStatus(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPublishBusy(false);
    }
  };

  const runPublishPackage = async (
    mode: "preview" | "create",
    forceUpdate = false,
  ) => {
    const active = itemRef.current;
    if (!active) return;
    if (dirtyRef.current) {
      const ok = await flush();
      if (!ok) return;
    }
    setPublishBusy(true);
    setError("");
    try {
      const result = await api.libraryPublishPackage(
        active.personaId,
        active.id,
        {
          mode,
          forceUpdate: forceUpdate || undefined,
          platforms: formRef.current.targetPlatforms.length
            ? formRef.current.targetPlatforms
            : undefined,
          schedule: pkgSchedule.trim() || null,
          writeFiles: true,
        },
      );
      setPublishPreview(result);
      setPublishOpen(true);
      if (mode === "create" && result.episode) {
        setPublishStatus({
          linked: true,
          episode: result.episode,
          tasks: result.tasks ?? [],
        });
        if (result.item) {
          setItem(result.item);
          itemRef.current = result.item;
          revisionRef.current = result.item.revision;
          const next = formOf(result.item);
          setForm(next);
          formRef.current = next;
          signatureRef.current = JSON.stringify(payloadOf(next));
          onSaved(result.item);
        }
        setNotice(
          result.updated
            ? result.filesWritten
              ? `已将最新稿件同步回发布工程「${result.episode.id}」（保留已有 skip/成片/封面）。`
              : `已同步最新稿件到发布工程「${result.episode.id}」数据库快照。`
            : result.existed
              ? `已关联已有发布工程「${result.episode.id}」。`
              : result.filesWritten
                ? `已生成发布工程「${result.episode.id}」，并写入发布素材.md 与 publish.json。`
                : `已登记发布工程「${result.episode.id}」（未配置或未找到工程根目录，仅写入数据库快照）。`,
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPublishBusy(false);
    }
  };

  const copyPreviewMarkdown = async () => {
    if (!publishPreview?.markdown) return;
    try {
      await navigator.clipboard.writeText(publishPreview.markdown);
      setNotice("已复制发布素材.md 到剪贴板。");
    } catch {
      setError("复制失败，请手动选中文本复制。");
    }
  };

  const removeItem = async () => {
    const active = itemRef.current;
    if (!active) return;
    if (
      !window.confirm(
        `确定永久删除「${active.title || "未命名内容"}」？版本历史与待确认建议也会一并删除（已生成的发布工程会保留）。`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api.deleteLibraryItem(active.personaId, active.id);
      dirtyRef.current = false;
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!current) return;
    if (!form.title.trim()) {
      setError("先给这条内容一个标题");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = payloadOf(form);
      const saved = await api.saveLibrary({
        ...payload,
        personaId: current.id,
        platform: payload.platform ?? undefined,
        kind: form.status === "saved" ? "inspiration" : "topic",
      });
      setItem(saved);
      itemRef.current = saved;
      revisionRef.current = saved.revision;
      signatureRef.current = JSON.stringify(payloadOf(form));
      setSaveState("saved");
      setSavedAt("刚刚");
      setNotice("内容已创建，之后的修改会自动保存");
      onSaved(saved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const reloadLatest = async () => {
    const active = itemRef.current;
    if (!active) return;
    setBusy(true);
    try {
      const latest = await api.libraryItem(active.personaId, active.id);
      setItem(latest);
      itemRef.current = latest;
      revisionRef.current = latest.revision;
      const next = formOf(latest);
      setForm(next);
      formRef.current = next;
      signatureRef.current = JSON.stringify(payloadOf(next));
      setSaveState("saved");
      setError("");
      onSaved(latest);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openVersions = async () => {
    const active = itemRef.current;
    if (!active) return;
    setVersionsOpen((value) => !value);
    if (versions !== null) return;
    try {
      const result = await api.libraryVersions(active.personaId, active.id);
      setVersions(result.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const restore = async (version: LibraryVersion) => {
    const active = itemRef.current;
    if (!active) return;
    if (
      !window.confirm(
        `恢复到版本 r${version.revision}？当前内容会保存为一个新版本，不会丢失。`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const saved = await api.restoreLibraryVersion(
        active.personaId,
        active.id,
        version.id,
      );
      setItem(saved);
      itemRef.current = saved;
      revisionRef.current = saved.revision;
      const next = formOf(saved);
      setForm(next);
      formRef.current = next;
      signatureRef.current = JSON.stringify(payloadOf(next));
      setVersions(null);
      setSaveState("saved");
      setNotice(`已恢复到 r${version.revision}，并生成新版本 r${saved.revision}`);
      onSaved(saved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const applyProposal = async (proposal: LibraryProposal) => {
    const active = itemRef.current;
    if (!active) return;
    if (dirtyRef.current) {
      setError("当前还有未保存的修改，先保存再应用建议。");
      return;
    }
    const stale = active.revision !== proposal.baseRevision;
    if (
      stale &&
      !window.confirm(
        `这条建议基于 r${proposal.baseRevision}，当前稿件已是 r${active.revision}。应用会按下面展示的 diff 覆盖建议中的字段，确定吗？`,
      )
    )
      return;

    setProposalBusy(proposal.id);
    setError("");
    try {
      const result = await api.applyLibraryProposal(
        active.personaId,
        proposal.id,
        stale,
      );
      const saved = result.item;
      setItem(saved);
      itemRef.current = saved;
      revisionRef.current = saved.revision;
      const next = formOf(saved);
      setForm(next);
      formRef.current = next;
      signatureRef.current = JSON.stringify(payloadOf(next));
      // Applying one proposal makes every other pending suggestion for this
      // item stale, and the server discards them in the same operation.
      setProposals([]);
      setSaveState("saved");
      setSavedAt(
        new Intl.DateTimeFormat("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date()),
      );
      setNotice(
        result.discardedOthers > 0
          ? `已应用建议，生成 r${saved.revision}；另外 ${result.discardedOthers} 条基于旧版本的建议已失效。`
          : `已应用建议，生成 r${saved.revision}。`,
      );
      onSaved(saved);
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      setError(
        status === 409
          ? "稿件在确认期间又被更新了，这条建议没有应用。请重新打开内容查看最新版本。"
          : reason instanceof Error
            ? reason.message
            : String(reason),
      );
    } finally {
      setProposalBusy(null);
    }
  };

  const discardProposal = async (proposal: LibraryProposal) => {
    const active = itemRef.current;
    if (!active) return;
    if (!window.confirm("忽略这条建议？稿件内容不会变化。")) return;
    setProposalBusy(proposal.id);
    setError("");
    try {
      await api.discardLibraryProposal(active.personaId, proposal.id);
      setProposals((prev) =>
        (prev ?? []).filter((row) => row.id !== proposal.id),
      );
      setNotice("已忽略这条建议。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setProposalBusy(null);
    }
  };

  const close = async () => {
    if (itemRef.current && dirtyRef.current) await flush();
    if (dirtyRef.current) {
      if (!window.confirm("还有修改没有保存成功，确定关闭吗？")) return;
    }
    onClose();
  };

  const stateLabel = useMemo(() => {
    if (!item) return "新建后自动保存";
    if (saveState === "saving") return "正在保存…";
    if (saveState === "saved")
      return savedAt ? `已保存 ${savedAt}` : "已保存";
    if (saveState === "conflict") return "版本冲突";
    if (saveState === "error") return "保存失败";
    return dirtyRef.current ? "有未保存修改" : "已同步";
  }, [item, saveState, savedAt]);

  return (
    <Panel
      title={item ? "编辑内容" : "新建内容"}
      onClose={() => void close()}
      wide
      className="library-studio-panel"
    >
      <form
        className="library-studio-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!item) void create();
          else void flush();
        }}
      >
        <div className="library-studio-split">
          <aside className="library-studio-sidebar" aria-label="内容参数">
            <FieldGroup>
              <Notice message={error} error onClose={() => setError("")} />
              <Notice message={notice} onClose={() => setNotice("")} />
              <div className="library-editor-status">
                <span className={"save-" + saveState}>
                  {saveState === "saving" ? (
                    <ClockIcon size={14} />
                  ) : saveState === "error" || saveState === "conflict" ? (
                    <WarningCircleIcon size={14} />
                  ) : (
                    <CheckCircleIcon size={14} />
                  )}
                  {stateLabel}
                </span>
                {saveState === "conflict" ? (
                  <Button
                    size="sm"
                    onClick={() => void reloadLatest()}
                    disabled={busy}
                  >
                    载入最新
                  </Button>
                ) : null}
              </div>

              {item?.coverUrl ? (
                <div className="library-studio-cover">
                  <Cover
                    src={item.coverUrl}
                    className="library-cover-img"
                    alt={item.title}
                  />
                </div>
              ) : null}

              <Field label="标题">
                <Input
                  autoFocus
                  required
                  maxLength={200}
                  placeholder="记录一个值得继续创作的想法"
                  value={form.title}
                  onChange={(event) => set("title", event.target.value)}
                />
              </Field>

              <div className="library-studio-grid-2">
                <Field label="创作进度">
                  <Select
                    value={form.status}
                    onChange={(event) =>
                      set("status", event.target.value as LibraryStatus)
                    }
                  >
                    {LIBRARY_STAGES.map((stage) => (
                      <option key={stage.id} value={stage.id}>
                        {stage.label}
                      </option>
                    ))}
                    {form.status === "archived" ? (
                      <option value="archived">已归档</option>
                    ) : null}
                  </Select>
                </Field>
                <Field label="文件夹">
                  <Select
                    value={form.folderId}
                    onChange={(event) => set("folderId", event.target.value)}
                  >
                    <option value="">未分组</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <Field label={item?.postId ? "来源平台" : "主目标平台"}>
                <Select
                  disabled={!!item?.postId}
                  value={form.platform}
                  onChange={(event) => set("platform", event.target.value)}
                >
                  <option value="">暂不指定</option>
                  {Object.entries(PLATFORM_LABELS).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="标签" hint="用逗号或顿号分隔">
                <Input
                  value={form.tags}
                  onChange={(event) => set("tags", event.target.value)}
                  placeholder="想法、案例、口播、待补素材"
                />
              </Field>

              <Field label="创作角度">
                <Textarea
                  rows={3}
                  maxLength={1000}
                  value={form.angle}
                  onChange={(event) => set("angle", event.target.value)}
                  placeholder="准备回应什么问题？加入什么自己的经历或观点？"
                />
              </Field>

              <Field
                label="计划发布平台"
                hint="转为发布任务时自动按各平台字数裁切文案"
              >
                <div className="ops-chip-group library-studio-chips">
                  {PUBLISH_PLATFORMS.map((platform) => (
                    <PlatformChip
                      key={platform}
                      platform={platform}
                      label={PUBLISH_PLATFORM_LABELS[platform]}
                      selected={form.targetPlatforms.includes(platform)}
                      onToggle={() => toggleTargetPlatform(platform)}
                    />
                  ))}
                </div>
              </Field>

              {item && proposals?.length ? (
                <section
                  className="library-proposals"
                  aria-label="Agent 修改建议"
                >
                  <header>
                    <span className="library-proposals-title">
                      <SparkleIcon size={15} />
                      Agent 建议
                    </span>
                    <span className="ui-muted">
                      {proposals.length} 条待确认
                    </span>
                  </header>
                  {proposals.map((proposal) => {
                    const stale = item.revision !== proposal.baseRevision;
                    return (
                      <article className="library-proposal" key={proposal.id}>
                        <div className="library-proposal-head">
                          <div>
                            <strong>
                              {proposal.summary || "建议修改稿件"}
                            </strong>
                            <small>
                              基于 r{proposal.baseRevision} ·{" "}
                              {new Date(proposal.createdAt).toLocaleString(
                                "zh-CN",
                              )}
                            </small>
                          </div>
                          <div className="ui-actions">
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={
                                proposalBusy !== null ||
                                busy ||
                                saveState === "saving"
                              }
                              onClick={() => void applyProposal(proposal)}
                            >
                              {proposalBusy === proposal.id
                                ? "应用中…"
                                : stale
                                  ? "仍要应用"
                                  : "应用"}
                            </Button>
                            <Button
                              size="sm"
                              disabled={proposalBusy !== null || busy}
                              onClick={() => void discardProposal(proposal)}
                            >
                              忽略
                            </Button>
                          </div>
                        </div>
                        {stale ? (
                          <p className="library-proposal-stale">
                            稿件已从 r{proposal.baseRevision} 更新到 r
                            {item.revision}；diff 以当前稿件为基准。
                          </p>
                        ) : null}
                        <ProposalDiff
                          item={item}
                          proposal={proposal}
                          folders={folders}
                        />
                      </article>
                    );
                  })}
                </section>
              ) : null}

              {item ? (
                <div
                  className="library-version-box"
                  style={{ display: "grid", gap: 10 }}
                >
                  <button
                    type="button"
                    className="ui-text-button"
                    style={{ justifySelf: "start", textAlign: "left" }}
                    onClick={() => setPublishOpen((value) => !value)}
                  >
                    <PaperPlaneTiltIcon size={15} />
                    {publishStatus?.linked && publishStatus.episode
                      ? `发布工程：${publishStatus.episode.id}（${publishStatus.tasks.filter((t) => t.state === "published").length}/${publishStatus.tasks.length} 已发）`
                      : publishOpen
                        ? "收起发布工程"
                        : "生成发布工程 / 多平台素材"}
                  </button>
                  {publishOpen ? (
                    <div style={{ display: "grid", gap: 10, paddingTop: 2 }}>
                      {publishStatus?.linked && publishStatus.episode ? (
                        <div style={{ display: "grid", gap: 8 }}>
                          <div className="ui-muted" style={{ fontSize: 12 }}>
                            {publishStatus.episode.schedule
                              ? `定时：${publishStatus.episode.schedule}`
                              : "未设定时"}
                            {publishStatus.episode.dir
                              ? ` · ${publishStatus.episode.dir}`
                              : " · 仅数据库快照"}
                          </div>
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: 5,
                            }}
                          >
                            {publishStatus.tasks.map((task) => (
                              <span
                                key={task.platform}
                                style={{
                                  fontSize: 11.5,
                                  padding: "2px 8px",
                                  borderRadius: 999,
                                  background: "#fff",
                                  border: "1px solid var(--line2)",
                                }}
                              >
                                {PUBLISH_PLATFORM_LABELS[
                                  task.platform as PublishPlatform
                                ] ?? task.platform}
                                ：
                                {PUBLISH_TASK_STATE_LABEL[task.state] ??
                                  task.state}
                              </span>
                            ))}
                          </div>
                          <div className="ui-actions" style={{ flexWrap: "wrap" }}>
                            <Button
                              type="button"
                              size="sm"
                              variant="primary"
                              disabled={publishBusy || busy}
                              onClick={() => void runPublishPackage("create", true)}
                            >
                              {publishBusy ? "同步中…" : "同步最新稿件"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={publishBusy || busy}
                              onClick={() => void runPublishPackage("preview")}
                            >
                              预览素材
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={publishBusy}
                              onClick={() => void refreshPublishStatus()}
                            >
                              刷新
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                const targetId = publishStatus.episode!.id;
                                onClose();
                                navigate(
                                  `/publishing?view=${encodeURIComponent(`#/ep/${targetId}`)}`,
                                );
                              }}
                            >
                              <ArrowSquareOutIcon size={14} />
                              详情
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: "grid", gap: 8 }}>
                          <Field label="定时发布（可选）">
                            <Input
                              type="datetime-local"
                              value={pkgSchedule}
                              onChange={(event) =>
                                setPkgSchedule(event.target.value)
                              }
                            />
                          </Field>
                          <div className="ui-actions">
                            <Button
                              type="button"
                              size="sm"
                              disabled={publishBusy || busy}
                              onClick={() => void runPublishPackage("preview")}
                            >
                              {publishBusy ? "生成中…" : "预览文案"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="primary"
                              disabled={publishBusy || busy}
                              onClick={() => void runPublishPackage("create")}
                            >
                              {publishBusy ? "创建中…" : "转为发布任务"}
                            </Button>
                          </div>
                        </div>
                      )}
                      {publishPreview ? (
                        <div style={{ display: "grid", gap: 6 }}>
                          {publishPreview.suggestedDir ? (
                            <div
                              className="ui-muted"
                              style={{ fontSize: 11.5, wordBreak: "break-all" }}
                            >
                              目录：{publishPreview.suggestedDir}
                            </div>
                          ) : publishPreview.rootPathConfigured === false ? (
                            <div className="ui-muted" style={{ fontSize: 11.5 }}>
                              未配置工程根目录，将仅写入数据库快照。
                            </div>
                          ) : null}
                          {publishPreview.warnings.length ? (
                            <ul
                              style={{
                                margin: 0,
                                paddingLeft: 16,
                                fontSize: 11.5,
                                color: "var(--warn, #b45309)",
                              }}
                            >
                              {publishPreview.warnings.map((warning, idx) => (
                                <li key={idx}>{warning}</li>
                              ))}
                            </ul>
                          ) : null}
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                            }}
                          >
                            <span className="ui-muted" style={{ fontSize: 11.5 }}>
                              发布素材.md（{publishPreview.platforms.length} 平台）
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => void copyPreviewMarkdown()}
                            >
                              <CopyIcon size={13} />
                              复制
                            </Button>
                          </div>
                          <pre
                            style={{
                              margin: 0,
                              padding: 9,
                              maxHeight: 180,
                              overflow: "auto",
                              fontSize: 11.5,
                              lineHeight: 1.5,
                              whiteSpace: "pre-wrap",
                              borderRadius: 8,
                              border: "1px solid var(--line)",
                              background: "#fff",
                            }}
                          >
                            {publishPreview.markdown}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {item ? (
                <div className="library-version-box">
                  <button
                    type="button"
                    className="ui-text-button"
                    onClick={() => void openVersions()}
                  >
                    <ArrowCounterClockwiseIcon size={15} />
                    {versionsOpen ? "收起版本历史" : "版本历史"}
                  </button>
                  {versionsOpen ? (
                    versions === null ? (
                      <p className="ui-muted">加载版本…</p>
                    ) : versions.length ? (
                      <div className="library-version-list">
                        {versions.map((version) => (
                          <div key={version.id}>
                            <span>
                              r{version.revision} · {version.source} ·{" "}
                              {new Date(version.createdAt).toLocaleString(
                                "zh-CN",
                              )}
                            </span>
                            <button
                              type="button"
                              className="ui-text-button"
                              disabled={busy}
                              onClick={() => void restore(version)}
                            >
                              恢复
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="ui-muted">还没有历史版本。</p>
                    )
                  ) : null}
                </div>
              ) : null}
            </FieldGroup>
          </aside>

          <section className="library-studio-main" aria-label="Markdown 编辑器">
            <div className="library-studio-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={editorTab === "body"}
                className={`library-studio-tab${editorTab === "body" ? " is-active" : ""}`}
                onClick={() => setEditorTab("body")}
              >
                正文与想法
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={editorTab === "notes"}
                className={`library-studio-tab${editorTab === "notes" ? " is-active" : ""}`}
                onClick={() => setEditorTab("notes")}
              >
                来源素材与备注
                {form.notes.trim() ? (
                  <small>{form.notes.trim().length}</small>
                ) : null}
              </button>
              <span className="library-studio-tab-hint">
                {form.title.trim() || "未命名内容"}
              </span>
            </div>

            <div className="library-studio-editor-wrap">
              {editorTab === "body" ? (
                <MarkdownEditor
                  key="body-pane"
                  ariaLabel="正文与想法"
                  fillHeight
                  value={form.body}
                  onChange={(next) => set("body", next)}
                  onUploadImage={uploadImage}
                  placeholder="直接写下你的想法、提纲或完整稿件，支持 # 标题、**加粗**、- 列表、- [ ] 待办，Ctrl+V 可直接粘贴或拖拽图片…"
                />
              ) : (
                <MarkdownEditor
                  key="notes-pane"
                  ariaLabel="来源素材与备注"
                  fillHeight
                  value={form.notes}
                  onChange={(next) => set("notes", next)}
                  onUploadImage={uploadImage}
                  placeholder="原帖摘录、参考案例、灵感碎片或截图，不会覆盖正式正文…"
                />
              )}
            </div>
          </section>
        </div>

        <footer className="library-studio-footer">
          {item ? (
            <Button
              type="button"
              variant="danger"
              disabled={busy || publishBusy}
              onClick={() => void removeItem()}
            >
              <TrashIcon size={14} />
              删除
            </Button>
          ) : (
            <span className="ui-muted" style={{ fontSize: 12 }}>
              创建后自动开启版本记录与实时保存
            </span>
          )}
          <div className="ui-actions" style={{ marginLeft: "auto" }}>
            <Button type="button" disabled={busy} onClick={() => void close()}>
              关闭
            </Button>
            {item ? (
              <Button
                variant="primary"
                type="submit"
                disabled={busy || saveState === "saving"}
              >
                保存
              </Button>
            ) : (
              <Button variant="primary" type="submit" disabled={busy}>
                {busy ? "创建中…" : "创建内容"}
              </Button>
            )}
          </div>
        </footer>
      </form>
    </Panel>
  );
}
