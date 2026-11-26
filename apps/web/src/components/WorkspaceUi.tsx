import { type ButtonHTMLAttributes, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  DotsThreeIcon,
  MagnifyingGlassIcon,
  XIcon,
  TrayIcon,
  CheckCircleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";

export function IconButton({
  label,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <Tooltip.Provider delayDuration={400}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            aria-label={label}
            className={`ui-icon-button ${className}`}
            {...props}
          >
            {children}
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="ui-tooltip" sideOffset={6}>
            {label}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
export function ActionMenu({
  label = "更多操作",
  items,
}: {
  label?: string;
  items: Array<{
    label: string;
    icon?: ReactNode;
    action: () => void;
    danger?: boolean;
    disabled?: boolean;
  }>;
}) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button type="button" className="ui-icon-button" aria-label={label}>
          <DotsThreeIcon size={20} weight="bold" />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content className="ui-menu" sideOffset={5} align="end">
          {items.map((item) => (
            <Dropdown.Item
              key={item.label}
              className={`ui-menu-item ${item.danger ? "danger" : ""}`}
              disabled={item.disabled}
              onSelect={item.action}
            >
              {item.icon}
              {item.label}
            </Dropdown.Item>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
export function Panel({
  title,
  description,
  children,
  onClose,
  wide = false,
  drawer = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  drawer?: boolean;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ui-overlay" />
        <Dialog.Content
          className={`ui-panel ${drawer ? "ui-drawer" : ""} ${wide ? "ui-panel-wide" : ""}`}
        >
          <header className="ui-panel-head">
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Description className={description ? "" : "sr-only"}>
                {description || title}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button className="ui-icon-button" aria-label="关闭弹窗">
                <XIcon size={20} />
              </button>
            </Dialog.Close>
          </header>
          <div className="ui-panel-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder = "搜索内容、作者或关键词",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="ui-search">
      <MagnifyingGlassIcon size={17} />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
export function FilterTabs({
  value,
  onChange,
  items,
}: {
  value: string;
  onChange: (value: string) => void;
  items: Array<{ id: string; label: string; count?: number }>;
}) {
  return (
    <div className="ui-filter-tabs" role="group" aria-label="内容筛选">
      {items.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-pressed={value === item.id}
          onClick={() => onChange(item.id)}
        >
          {item.label}
          {item.count !== undefined ? <span>{item.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
export function Notice({
  message,
  error = false,
  onClose,
}: {
  message: string;
  error?: boolean;
  onClose?: () => void;
}) {
  if (!message) return null;
  return (
    <div
      className={`ui-notice ${error ? "is-error" : ""}`}
      role={error ? "alert" : "status"}
    >
      {error ? <WarningCircleIcon size={18} /> : <CheckCircleIcon size={18} />}
      <span>{message}</span>
      {onClose ? (
        <button
          className="ui-icon-button"
          aria-label="关闭提示"
          onClick={onClose}
        >
          <XIcon size={16} />
        </button>
      ) : null}
    </div>
  );
}
export function EmptyState({
  title = "暂无内容",
  description,
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <div className="ui-empty-icon">
        <TrayIcon size={28} weight="duotone" />
      </div>
      <strong>{title}</strong>
      {description ? <p>{description}</p> : null}
      {action}
    </div>
  );
}
export function LoadingGrid() {
  return (
    <div className="content-grid" aria-label="正在加载" role="status">
      {Array.from({ length: 8 }, (_, i) => (
        <div className="ui-skeleton-card" key={i}>
          <div />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}
export function MetricStrip({
  items,
}: {
  items: Array<{ label: string; value: ReactNode; note?: string }>;
}) {
  return (
    <div className="ui-metric-strip">
      {items.map((item) => (
        <div key={item.label}>
          <span>{item.label}</span>
          <strong>{item.value}</strong>
          {item.note ? <small>{item.note}</small> : null}
        </div>
      ))}
    </div>
  );
}
export function openExternal(url: string) {
  if (/^https?:\/\//i.test(url))
    window.open(url, "_blank", "noopener,noreferrer");
}
