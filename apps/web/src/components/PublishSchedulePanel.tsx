import { useRef, useState } from "react";
import { api, type PublishScheduleRule, type PublishSchedules } from "../api";
import { Button } from "./ui";

interface DraftItem {
  mode: "interval" | "daily";
  minutes: string;
  times: string;
}

function summarize(rule: PublishScheduleRule): string {
  if (rule.mode === "daily") {
    return `每天 ${rule.times.join("、")}（北京时间）`;
  }
  return `每 ${rule.minutes} 分钟巡检一次`;
}

function toDraft(rule: PublishScheduleRule): DraftItem {
  return rule.mode === "daily"
    ? { mode: "daily", minutes: "60", times: rule.times.join(", ") }
    : { mode: "interval", minutes: String(rule.minutes), times: "09:00, 21:00" };
}

export function PublishSchedulePanel({
  schedules,
  doctorDay,
  metricsDay,
  onSaved,
}: {
  schedules: PublishSchedules;
  doctorDay?: string;
  metricsDay?: string;
  onSaved: (next: PublishSchedules, message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [original, setOriginal] = useState<PublishSchedules | null>(null);
  const [draft, setDraft] = useState<DraftItem>(() => toDraft(schedules.daemon));
  const [message, setMessage] = useState("");
  const firstSelectRef = useRef<HTMLSelectElement | null>(null);

  const openEditor = async () => {
    setMessage("");
    try {
      const latest = await api.publishSchedules();
      setOriginal(latest);
      setDraft(toDraft(latest.daemon));
      setEditing(true);
      queueMicrotask(() => firstSelectRef.current?.focus());
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "读取调度规则失败");
    }
  };

  const cancel = () => {
    setEditing(false);
    setOriginal(null);
    setMessage("");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const base = original ?? schedules;
    let nextRule: PublishScheduleRule;
    if (draft.mode === "interval") {
      const minutes = Number(draft.minutes.trim());
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
        setMessage("请输入 1–1440 的整数分钟");
        return;
      }
      nextRule = { mode: "interval", minutes };
    } else {
      const times = draft.times
        .split(/[,，、\s]+/)
        .map((part) => part.trim())
        .filter(Boolean);
      if (!times.length) {
        setMessage("请至少输入一个 24 小时制时刻（如 09:00, 18:30）");
        return;
      }
      nextRule = { mode: "daily", times };
    }
    setSaving(true);
    setMessage("");
    try {
      const saved = await api.savePublishSchedules({ daemon: nextRule }, base);
      setEditing(false);
      setOriginal(null);
      onSaved(saved, "已保存发布守护进程调度规则");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "保存调度规则失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ops-panel" style={{ gap: 16 }}>
      <div className="ops-panel-head" style={{ marginBottom: 0 }}>
        <div>
          <h3>发布守护进程调度</h3>
          <p>
            由服务端主进程运行（上海时间），负责扫描新计划、取发布链接、等待确认提醒、72 小时加密采样、登录保活与每日体检。
          </p>
        </div>
        {!editing ? (
          <Button size="sm" variant="primary" onClick={() => void openEditor()}>
            修改巡检频率
          </Button>
        ) : null}
      </div>

      {!editing ? (
        <div
          className="row wrap"
          style={{
            padding: "12px 16px",
            borderRadius: 12,
            background: "var(--bg)",
            justifyContent: "space-between",
          }}
        >
          <span style={{ fontSize: 13.5 }}>
            当前巡检策略：<strong>{summarize(schedules.daemon)}</strong>
          </span>
          {message ? (
            <span role="status" className="ops-field-hint" style={{ color: "var(--crit)" }}>
              {message}
            </span>
          ) : null}
        </div>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          style={{
            display: "grid",
            gap: 14,
            padding: 16,
            borderRadius: 14,
            background: "var(--bg)",
          }}
        >
          <div className="ops-grid-2">
            <label className="ops-field">
              <span className="ops-field-label">调度方式</span>
              <select
                ref={firstSelectRef}
                className="ops-form-select"
                value={draft.mode}
                disabled={saving}
                onChange={(event) =>
                  setDraft((prev) => ({
                    ...prev,
                    mode: event.target.value === "daily" ? "daily" : "interval",
                  }))
                }
              >
                <option value="interval">按固定间隔</option>
                <option value="daily">每天定点执行</option>
              </select>
            </label>
            {draft.mode === "interval" ? (
              <label className="ops-field">
                <span className="ops-field-label">间隔（分钟，1–1440）</span>
                <input
                  className="ops-form-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={1440}
                  step={1}
                  required
                  disabled={saving}
                  value={draft.minutes}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, minutes: event.target.value }))
                  }
                />
              </label>
            ) : (
              <label className="ops-field">
                <span className="ops-field-label">每天时刻（24 小时制，逗号分隔）</span>
                <input
                  className="ops-form-input"
                  type="text"
                  required
                  disabled={saving}
                  placeholder="09:00, 14:00, 21:00"
                  value={draft.times}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, times: event.target.value }))
                  }
                />
              </label>
            )}
          </div>
          <div className="row wrap">
            <Button size="sm" variant="primary" type="submit" disabled={saving}>
              {saving ? "保存中…" : "保存规则"}
            </Button>
            <Button size="sm" type="button" disabled={saving} onClick={cancel}>
              取消
            </Button>
            {message ? (
              <span role="status" className="ops-field-hint" style={{ color: "var(--crit)" }}>
                {message}
              </span>
            ) : null}
          </div>
        </form>
      )}

      <div className="ops-daemon-rules">
        <div className="ops-daemon-rule">
          <strong>目录扫描 & 晚间预检</strong>
          <span>每 30 分钟扫描 rootPath 新建的未来排期；发布前一晚自动检查计划平台登录态。</span>
          <small>独立 5 分钟监听循环</small>
        </div>
        <div className="ops-daemon-rule">
          <strong>等待确认 & 回抓链接</strong>
          <span>每 20 分钟检查并提醒「待你点发布」任务；到期后自动回抓各平台发布链接。</span>
          <small>随守护进程巡检触发</small>
        </div>
        <div className="ops-daemon-rule">
          <strong>72 小时加密采样</strong>
          <span>新一期发布后 72 小时内，按系统设置的采样间隔自动采集播放曲线。</span>
          <small>间隔可在「系统与集成」调整</small>
        </div>
        <div className="ops-daemon-rule">
          <strong>每日体检（09:00 后）</strong>
          <span>检查所有已启用平台登录状态，掉线时通过飞书提醒重新扫码。</span>
          <small>已处理到：{doctorDay || "尚未执行"}</small>
        </div>
        <div className="ops-daemon-rule">
          <strong>每日流量与复盘（10:00 后）</strong>
          <span>采集全平台播放与粉丝，自动生成第 1/3/7 天复盘及周一战报。</span>
          <small>已处理到：{metricsDay || "尚未采集"}</small>
        </div>
        <div className="ops-daemon-rule">
          <strong>X 长文定时脚本</strong>
          <span>若使用本地插件的 article+quote 模式，在定时前 25 分钟精确唤醒。</span>
          <small>独立精确睡眠循环</small>
        </div>
      </div>
    </section>
  );
}
