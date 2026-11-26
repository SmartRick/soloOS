import { type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  DotsThreeIcon,
  MagnifyingGlassIcon,
  XIcon,
  TrayIcon,
  CheckCircleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
} from "./ui/dropdown-menu";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Alert, AlertDescription } from "./ui/alert";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyMedia,
  EmptyContent,
} from "./ui/empty";
import { Skeleton } from "./ui/skeleton";
import { Badge } from "./ui/badge";

export function IconButton({
  label,
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className={cn("ui-icon-button", className)}
          {...props}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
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
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="ui-icon-button"
          aria-label={label}
        >
          <DotsThreeIcon weight="bold" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6}>
        <DropdownMenuGroup>
          {items.map((item) => (
            <DropdownMenuItem
              key={item.label}
              disabled={item.disabled}
              variant={item.danger ? "destructive" : "default"}
              onSelect={item.action}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function Panel({
  title,
  description,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className={cn("ui-panel", wide && "ui-panel-wide")}>
        <DialogHeader className="ui-panel-head">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={cn(!description && "sr-only")}>
            {description || title}
          </DialogDescription>
        </DialogHeader>
        <div className="ui-panel-body">{children}</div>
      </DialogContent>
    </Dialog>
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
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
      className="ui-filter-tabs"
      aria-label="内容筛选"
      spacing={1}
      size="sm"
    >
      {items.map((item) => (
        <ToggleGroupItem key={item.id} value={item.id}>
          {item.label}
          {item.count !== undefined ? (
            <Badge variant="secondary">{item.count}</Badge>
          ) : null}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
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
    <Alert
      variant={error ? "destructive" : "default"}
      className={cn("ui-notice", error && "is-error")}
      role={error ? "alert" : "status"}
    >
      {error ? <WarningCircleIcon /> : <CheckCircleIcon />}
      <AlertDescription>{message}</AlertDescription>
      {onClose ? (
        <Button
          variant="ghost"
          size="icon-xs"
          className="ui-icon-button"
          aria-label="关闭提示"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      ) : null}
    </Alert>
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
    <Empty className="ui-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TrayIcon weight="duotone" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
export function LoadingGrid() {
  return (
    <div className="content-grid" aria-label="正在加载" role="status">
      {Array.from({ length: 8 }, (_, index) => (
        <Card className="ui-skeleton-card" key={index}>
          <Skeleton className="ui-skeleton-cover" />
          <Skeleton className="ui-skeleton-line" />
          <Skeleton className="ui-skeleton-line is-short" />
        </Card>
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
    <Card className="ui-metric-strip">
      {items.map((item) => (
        <div key={item.label}>
          <span>{item.label}</span>
          <strong>{item.value}</strong>
          {item.note ? <small>{item.note}</small> : null}
        </div>
      ))}
    </Card>
  );
}
export function openExternal(url: string) {
  if (/^https?:\/\//i.test(url))
    window.open(url, "_blank", "noopener,noreferrer");
}
