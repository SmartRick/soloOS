import type { ReactNode } from "react";
import {
  CheckCircleIcon,
  FolderOpenIcon,
  GlobeIcon,
  PuzzlePieceIcon,
  UserCheckIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import type { LegacyPublishBoard } from "../api";
import { LegacyLogo } from "./LegacyLogo";
import { legacyPlatformName } from "./legacy-names";
import type { Page } from "../navigation";

export function AppleSwitch({
  checked,
  onChange,
  disabled = false,
  id,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  id?: string;
  label?: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <label className={`ops-switch-row${disabled ? " is-disabled" : ""}`}>
      <input
        id={id}
        type="checkbox"
        className="ops-switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label || hint ? (
        <span className="ops-switch-text">
          {label ? <span>{label}</span> : null}
          {hint ? <small>{hint}</small> : null}
        </span>
      ) : null}
    </label>
  );
}

export function PlatformChip({
  platform,
  selected,
  onToggle,
  disabled = false,
  label,
}: {
  platform: string;
  selected: boolean;
  onToggle: () => void;
  disabled?: boolean;
  label?: string;
}) {
  const name = label ?? legacyPlatformName(platform);
  return (
    <button
      type="button"
      className={`ops-chip${selected ? " is-selected" : ""}`}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onToggle}
    >
      <LegacyLogo platform={platform} size={16} />
      <span>{name}</span>
      {selected ? <i className="ops-chip-check" aria-hidden="true">✓</i> : null}
    </button>
  );
}

const STATUS_META: Record<string, { tone: string; icon: string; fallback: string }> = {
  published: { tone: "good", icon: "✓", fallback: "已发布" },
  ok: { tone: "good", icon: "✓", fallback: "正常" },
  scheduled: { tone: "info", icon: "◷", fallback: "已定时" },
  running: { tone: "info", icon: "…", fallback: "处理中" },
  awaiting_user: { tone: "warn", icon: "!", fallback: "待你点发布" },
  filled: { tone: "warn", icon: "!", fallback: "已填写" },
  failed: { tone: "crit", icon: "✕", fallback: "异常" },
  not_logged_in: { tone: "crit", icon: "✕", fallback: "未登录" },
  out: { tone: "crit", icon: "✕", fallback: "未登录" },
  planned: { tone: "plan", icon: "·", fallback: "计划中" },
  pending: { tone: "idle", icon: "·", fallback: "等待" },
  idle: { tone: "idle", icon: "?", fallback: "未检查" },
  skipped: { tone: "off", icon: "–", fallback: "已跳过" },
  stopped: { tone: "off", icon: "–", fallback: "已停止" },
  off: { tone: "off", icon: "–", fallback: "已停用" },
};

export function StatusChip({
  state,
  label,
}: {
  state: string;
  label?: string;
}) {
  const meta = STATUS_META[state] ?? { tone: "idle", icon: "·", fallback: state };
  return (
    <span className={`ops-status is-${meta.tone}`}>
      <i aria-hidden="true">{meta.icon}</i>
      <span>{label || meta.fallback}</span>
    </span>
  );
}

export function ReadinessStrip({
  health,
  demo = false,
  onNavigate,
  onDoctor,
  doctorBusy = false,
}: {
  health: LegacyPublishBoard["health"] | null;
  demo?: boolean;
  onNavigate: (page: Page) => void;
  onDoctor?: () => void;
  doctorBusy?: boolean;
}) {
  if (!health) return null;
  const activePlatforms = health.platforms.filter((p) => !p.disabled);
  const okCount = activePlatforms.filter((p) => p.state === "ok").length;
  const badCount = activePlatforms.filter((p) => p.state && p.state !== "ok").length;
  const uncheckedCount = activePlatforms.filter((p) => !p.state).length;
  const loginTone =
    badCount > 0 ? "crit" : uncheckedCount === activePlatforms.length ? "warn" : "good";
  const loginText =
    badCount > 0
      ? `${badCount} 家掉线 · ${okCount}/${activePlatforms.length} 已登录`
      : uncheckedCount === activePlatforms.length
        ? `待检查（共 ${activePlatforms.length} 家）`
        : `${okCount}/${activePlatforms.length} 已登录`;

  const rootTone = health.nas ? "good" : health.rootPath ? "crit" : "warn";
  const rootText = health.nas
    ? health.rootPath
    : health.rootPath
      ? `路径不可访问：${health.rootPath}`
      : "未配置工程根目录";

  const pluginTone = health.plugin?.installed ? "good" : "warn";
  const pluginText = health.plugin?.installed
    ? `${health.plugin.source === "local" ? "本地" : "商店版"}${health.plugin.version ? ` v${health.plugin.version}` : ""}`
    : "未检测到助手插件";

  const chromeTone = health.chrome ? "good" : "idle";
  const chromeText = health.chrome ? "已启动" : "按需拉起";

  return (
    <div className="ops-readiness" role="region" aria-label="发布环境就绪状态">
      <button
        type="button"
        className={`ops-ready-item is-${rootTone}`}
        onClick={() => onNavigate("system")}
        title={rootText}
      >
        <FolderOpenIcon size={15} weight="duotone" />
        <span className="ops-ready-label">根目录</span>
        <strong className="ops-ready-val">{health.nas ? "已就绪" : health.rootPath ? "不可达" : "未配置"}</strong>
      </button>
      <button
        type="button"
        className={`ops-ready-item is-${pluginTone}`}
        onClick={() => onNavigate("system")}
        title={health.plugin?.installed ? pluginText : "需在专用 Chrome 安装「麦田发布助手」插件"}
      >
        <PuzzlePieceIcon size={15} weight="duotone" />
        <span className="ops-ready-label">发布助手</span>
        <strong className="ops-ready-val">{pluginText}</strong>
      </button>
      <button
        type="button"
        className={`ops-ready-item is-${chromeTone}`}
        onClick={() => onNavigate("system")}
        title={`驱动模式：${health.driver || "direct"}`}
      >
        <GlobeIcon size={15} weight="duotone" />
        <span className="ops-ready-label">专用 Chrome</span>
        <strong className="ops-ready-val">{chromeText}</strong>
      </button>
      <button
        type="button"
        className={`ops-ready-item is-${loginTone}`}
        onClick={() => onNavigate("system")}
      >
        <UserCheckIcon size={15} weight="duotone" />
        <span className="ops-ready-label">平台登录</span>
        <strong className="ops-ready-val">{loginText}</strong>
      </button>
      <div className="ops-ready-actions">
        {demo ? (
          <span className="ops-ready-note">
            <WarningCircleIcon size={14} /> 演示模式不执行真实上传
          </span>
        ) : onDoctor ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={doctorBusy}
            onClick={onDoctor}
          >
            <CheckCircleIcon size={14} />
            {doctorBusy ? "体检中…" : "检查登录"}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => onNavigate("system")}
        >
          环境设置
        </button>
      </div>
    </div>
  );
}
