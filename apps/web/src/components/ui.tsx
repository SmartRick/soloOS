import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";
import { Button as ShadcnButton } from "./ui/button";
import {
  Card as ShadcnCard,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "./ui/card";
import { Badge as ShadcnBadge } from "./ui/badge";
import { Input as ShadcnInput } from "./ui/input";
import { Textarea as ShadcnTextarea } from "./ui/textarea";
import { NativeSelect } from "./ui/native-select";
import { Field as ShadcnField, FieldLabel, FieldDescription } from "./ui/field";
import { Panel } from "./WorkspaceUi";

export function Button({
  variant = "default",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "ghost" | "danger";
  size?: "md" | "sm";
}) {
  const variants = {
    default: "secondary",
    primary: "default",
    ghost: "ghost",
    danger: "destructive",
  } as const;
  return (
    <ShadcnButton
      variant={variants[variant]}
      size={size === "md" ? "default" : "sm"}
      className={cn(
        "btn",
        variant === "primary" && "btn-primary",
        variant === "ghost" && "btn-ghost",
        variant === "danger" && "btn-danger",
        size === "sm" && "btn-sm",
        className,
      )}
      {...props}
    />
  );
}
export function Card({
  title,
  note,
  children,
  className,
}: {
  title?: string;
  note?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <ShadcnCard className={cn("card", className)}>
      {title ? (
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          {note ? <CardDescription>{note}</CardDescription> : null}
        </CardHeader>
      ) : null}
      <CardContent>{children}</CardContent>
    </ShadcnCard>
  );
}
export function Badge({
  children,
  tone = "default",
}: {
  children: ReactNode;
  tone?: "default" | "good" | "warn" | "crit" | "info";
}) {
  return (
    <ShadcnBadge
      variant="secondary"
      className={cn("badge", tone !== "default" && "badge-" + tone)}
    >
      {children}
    </ShadcnBadge>
  );
}
export function Stat({
  value,
  label,
  caption,
}: {
  value: ReactNode;
  label: string;
  caption?: string;
}) {
  return (
    <div className="stat">
      <div className="val">{value}</div>
      <div className="lab">{label}</div>
      {caption ? <div className="cap">{caption}</div> : null}
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function RequiredMark() {
  return (
    <span className="ui-required-mark" aria-hidden="true">
      *
    </span>
  );
}
export function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  const generatedId = useId();
  const child = Children.only(children);
  const control = isValidElement<{
    id?: string;
    required?: boolean;
    "aria-describedby"?: string;
  }>(child)
    ? child
    : null;
  const id = control?.props.id ?? generatedId;
  const hintId = id + "-hint";
  const hasTrailingStar = /\s*\*$/.test(label);
  const cleanLabel = hasTrailingStar ? label.replace(/\s*\*$/, "") : label;
  const isRequired = Boolean(required ?? (hasTrailingStar || control?.props.required));
  return (
    <ShadcnField className="field">
      <FieldLabel className="field-label" htmlFor={id}>
        {cleanLabel}
        {isRequired ? <RequiredMark /> : null}
      </FieldLabel>
      {control
        ? cloneElement(control, {
            id,
            "aria-describedby":
              [control.props["aria-describedby"], hint ? hintId : undefined]
                .filter(Boolean)
                .join(" ") || undefined,
          })
        : children}
      {hint ? (
        <FieldDescription id={hintId} className="hint">
          {hint}
        </FieldDescription>
      ) : null}
    </ShadcnField>
  );
}
export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return <ShadcnInput className={cn("input", className)} {...props} />;
}
export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <ShadcnTextarea className={cn("textarea", className)} {...props} />;
}
export function Select({
  className,
  size: _size,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return <NativeSelect className={cn("select", className)} {...props} />;
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <Panel title={title} onClose={onClose} wide>
      {children}
    </Panel>
  );
}

export function formatNumber(value: number | null | undefined): string {
  if (value == null) return "—";
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return value.toLocaleString("zh-CN");
}

export function formatMoney(value: number): string {
  return `$${value.toFixed(4)}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const PLATFORM_LABELS: Record<string, string> = {
  xiaohongshu: "小红书",
  douyin: "抖音",
  bilibili: "B站",
  kuaishou: "快手",
  zhihu: "知乎",
  channels: "视频号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
};

export const PLATFORM_COLORS: Record<string, string> = {
  xiaohongshu: "var(--p-xhs)",
  douyin: "var(--p-douyin)",
  bilibili: "var(--p-bilibili)",
  kuaishou: "var(--p-kuaishou)",
  zhihu: "var(--p-zhihu)",
  channels: "var(--p-channels)",
  youtube: "var(--p-youtube)",
  x: "var(--p-x)",
  instagram: "var(--p-instagram)",
  threads: "var(--p-threads)",
};
