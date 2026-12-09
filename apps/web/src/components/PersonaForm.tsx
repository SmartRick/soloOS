import { useState } from "react";
import { useNavigate } from "react-router";
import { SparkleIcon, ArrowRightIcon } from "@phosphor-icons/react";
import type { Persona, PersonaInput } from "@maitian/shared";
import { api } from "../api";
import { Button, Field, Input, Modal, Textarea } from "./ui";

const DEFAULT_FORM = {
  name: "",
  vertical: "",
  positioning: "",
  audience: "",
  goal: "",
  motivation: "",
  tone: "",
  keywords: "",
  excludeKeywords: "",
  formats: "",
  targetFollowersMin: "",
  targetFollowersMax: "",
  cadence: "",
  taboos: "",
};

export function PersonaForm({
  persona,
  onSaved,
  onClose,
}: {
  persona?: Persona | null;
  onSaved: (persona: Persona) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState(() => ({
    ...DEFAULT_FORM,
    ...(persona
      ? {
          name: persona.name,
          vertical: persona.vertical,
          positioning: persona.positioning,
          audience: persona.audience,
          goal: persona.goal,
          motivation: persona.motivation,
          tone: persona.tone,
          keywords: persona.keywords
            .filter((keyword) => keyword.kind !== "exclude")
            .map((keyword) => keyword.keyword)
            .join("、"),
          excludeKeywords: persona.keywords
            .filter((keyword) => keyword.kind === "exclude")
            .map((keyword) => keyword.keyword)
            .join("、"),
          formats: persona.formats.join("、"),
          targetFollowersMin: persona.targetFollowersMin?.toString() ?? "",
          targetFollowersMax: persona.targetFollowersMax?.toString() ?? "",
          cadence: persona.cadence,
          taboos: persona.taboos.join("、"),
        }
      : {}),
  }));
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set =
    (key: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const split = (value: string) =>
        value
          .split(/[、,，\n]/)
          .map((item) => item.trim())
          .filter(Boolean);
      const input: PersonaInput = {
        name: form.name.trim(),
        vertical: form.vertical.trim(),
        positioning: form.positioning.trim(),
        audience: form.audience.trim(),
        goal: form.goal.trim(),
        motivation: form.motivation.trim(),
        tone: form.tone.trim(),
        taboos: split(form.taboos),
        formats: split(form.formats),
        cadence: form.cadence.trim(),
        keywords: [
          ...split(form.keywords).map((keyword) => ({
            ...(persona?.keywords.find(
              (item) => item.keyword === keyword && item.kind !== "exclude",
            ) ?? { kind: "include" as const, weight: 1 }),
            keyword,
          })),
          ...split(form.excludeKeywords).map((keyword) => ({
            ...(persona?.keywords.find(
              (item) => item.keyword === keyword && item.kind === "exclude",
            ) ?? { weight: 1 }),
            keyword,
            kind: "exclude" as const,
          })),
        ],
      };
      input.targetFollowersMin = form.targetFollowersMin.trim()
        ? Number(form.targetFollowersMin)
        : null;
      input.targetFollowersMax = form.targetFollowersMax.trim()
        ? Number(form.targetFollowersMax)
        : null;
      const saved = persona
        ? await api.updatePersona(persona.id, input)
        : await api.createPersona(input);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={persona ? "编辑画像" : "新建画像"}
      onClose={onClose}
    >
      {error ? <div className="error-box">{error}</div> : null}
      <div className="persona-ai-shortcut">
        <div className="persona-ai-shortcut-copy">
          <SparkleIcon size={16} weight="duotone" />
          <div>
            <strong>
              {persona ? "想更省心地调整画像？" : "觉得表单字段太多？"}
            </strong>
            <span>
              {persona
                ? "让 AI 读完当前配置，通过点选卡片一步步帮你补全与优化。"
                : "和 AI 聊 3 个选择题，1 分钟自动生成定位、关键词与红线。"}
            </span>
          </div>
        </div>
        <Button
          size="sm"
          onClick={() => {
            onClose();
            navigate(
              persona ? "/agent?mode=edit-persona" : "/agent?mode=create-persona",
            );
          }}
        >
          AI 对话{persona ? "完善" : "创建"} <ArrowRightIcon size={13} />
        </Button>
      </div>
      <div className="grid grid-2">
        <Field label="画像名称" required>
          <Input
            required
            value={form.name}
            onChange={set("name")}
            placeholder="小说写作技巧"
          />
        </Field>
        <Field label="赛道">
          <Input
            value={form.vertical}
            onChange={set("vertical")}
            placeholder="网文写作 / 知识管理"
          />
        </Field>
      </div>
      <Field label="一句话定位">
        <Input
          value={form.positioning}
          onChange={set("positioning")}
          placeholder="帮新人作者写出能签约的开篇"
        />
      </Field>
      <div className="grid grid-2">
        <Field label="目标受众">
          <Textarea
            value={form.audience}
            onChange={set("audience")}
            placeholder="18–30 岁，首次写网文，卡在开篇"
          />
        </Field>
        <Field label="做这个号的目的">
          <Textarea
            value={form.goal}
            onChange={set("goal")}
            placeholder="涨粉 → 写作课 / 咨询"
          />
        </Field>
      </div>
      <Field
        label="创作动机"
        hint="这段会进入 Agent 上下文，帮助它理解你为什么做这个号。"
      >
        <Textarea
          value={form.motivation}
          onChange={set("motivation")}
          placeholder="自己扑街过，想系统复盘…"
        />
      </Field>
      <div className="grid grid-2">
        <Field label="文风">
          <Input
            value={form.tone}
            onChange={set("tone")}
            placeholder="直接、案例多、少术语"
          />
        </Field>
        <Field label="更新频率">
          <Input
            value={form.cadence}
            onChange={set("cadence")}
            placeholder="每周 3 条"
          />
        </Field>
      </div>
      <Field
        label="领域关键词"
        hint="用顿号或逗号分隔，后续用于搜索、推荐和趋势匹配。"
      >
        <Textarea
          value={form.keywords}
          onChange={set("keywords")}
          placeholder="黄金三章、开篇钩子、签约、爽点"
        />
      </Field>
      <div className="grid grid-2">
        <Field label="内容形式" hint="口播、图文卡片、录屏、对比图…">
          <Input
            value={form.formats}
            onChange={set("formats")}
            placeholder="口播、图文卡片、对比图"
          />
        </Field>
        <Field label="红线 / 禁忌" hint="用顿号分隔。">
          <Input
            value={form.taboos}
            onChange={set("taboos")}
            placeholder="洗稿、必爆承诺、卖焦虑"
          />
        </Field>
      </div>
      <div className="grid grid-2">
        <Field label="目标粉丝下限">
          <Input
            type="number"
            value={form.targetFollowersMin}
            onChange={set("targetFollowersMin")}
            placeholder="5000"
          />
        </Field>
        <Field label="目标粉丝上限">
          <Input
            type="number"
            value={form.targetFollowersMax}
            onChange={set("targetFollowersMax")}
            placeholder="30000"
          />
        </Field>
      </div>
      <Field label="排除关键词" hint="推荐时避开这些主题，多个词用顿号分隔。">
        <Input
          value={form.excludeKeywords}
          onChange={set("excludeKeywords")}
          placeholder="招聘、代写、广告"
        />
      </Field>
      <div className="modal-actions">
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          取消
        </Button>
        <Button
          variant="primary"
          onClick={submit}
          disabled={saving || !form.name.trim()}
        >
          {saving ? "保存中…" : "保存画像"}
        </Button>
      </div>
    </Modal>
  );
}
