import { useState } from "react";
import type { LibraryItem } from "@maitian/shared";
import { api } from "../api";
import { usePersona } from "../state/persona";
import { Button, Field, Input, Select, Textarea, PLATFORM_LABELS } from "./ui";
import { FieldGroup } from "./ui/field";
import { Panel, Notice } from "./WorkspaceUi";

export const LIBRARY_STAGES = [
  { id: "saved", label: "待整理" },
  { id: "selected", label: "已计划" },
  { id: "scripting", label: "创作中" },
  { id: "used", label: "已完成" },
];
export function stageLabel(status: string) {
  return status === "archived"
    ? "已归档"
    : (LIBRARY_STAGES.find((item) => item.id === status)?.label ?? "待整理");
}
export function LibraryEditor({
  item,
  onClose,
  onSaved,
}: {
  item?: LibraryItem;
  onClose: () => void;
  onSaved: (value: LibraryItem) => void;
}) {
  const { current } = usePersona();
  const [form, setForm] = useState({
    title: item?.title ?? "",
    angle: item?.angle ?? "",
    notes: item?.notes ?? "",
    tags: item?.tags.join("、") ?? "",
    status: item?.status === "inbox" ? "saved" : (item?.status ?? "saved"),
    platform: item?.platform ?? "",
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const set = (name: keyof typeof form, value: string) =>
    setForm((prev) => ({ ...prev, [name]: value }));
  const submit = async () => {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const patch = {
        title: form.title.trim(),
        angle: form.angle.trim(),
        notes: form.notes.trim(),
        tags: form.tags
          .split(/[、,，\n]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
        status: form.status,
      };
      const saved = item
        ? await api.updateLibrary(current.id, item.id, {
            ...patch,
            platform: form.platform || null,
          })
        : await api.saveLibrary({
            ...patch,
            personaId: current.id,
            kind: ["selected", "scripting", "used"].includes(form.status)
              ? "topic"
              : "inspiration",
            platform: form.platform || undefined,
          });
      onSaved(saved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={item ? "编辑内容" : "新建内容"}
      description={
        item?.postId ? "保留来源，补充你自己的创作角度与素材。" : undefined
      }
      onClose={() => {
        if (!busy) onClose();
      }}
      wide
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FieldGroup>
          <Notice message={error} error />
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
          <div className="ui-form-grid">
            <Field label="创作进度">
              <Select
                value={form.status}
                onChange={(event) => set("status", event.target.value)}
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
            <Field label={item?.postId ? "来源平台" : "目标平台"}>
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
          </div>
          <Field label="创作角度">
            <Textarea
              rows={2}
              maxLength={1000}
              value={form.angle}
              onChange={(event) => set("angle", event.target.value)}
              placeholder="准备回应什么问题？加入什么自己的经历或观点？"
            />
          </Field>
          <Field label="备注与草稿">
            <Textarea
              className="textarea draft-textarea"
              rows={8}
              maxLength={30000}
              value={form.notes}
              onChange={(event) => set("notes", event.target.value)}
              placeholder="素材、参考、脚本提纲，都可以先记在这里。"
            />
          </Field>
          <Field label="标签" hint="用逗号或顿号分隔">
            <Input
              value={form.tags}
              onChange={(event) => set("tags", event.target.value)}
              placeholder="案例、口播、待补素材"
            />
          </Field>
          <div className="ui-form-footer">
            <Button disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={busy || !form.title.trim()}
            >
              {busy ? "保存中…" : "保存内容"}
            </Button>
          </div>
        </FieldGroup>
      </form>
    </Panel>
  );
}
