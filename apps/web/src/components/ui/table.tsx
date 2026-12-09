import * as React from "react";
import { cn } from "@/lib/utils";

type TableVariant = "embedded" | "card";
type CellAlign = "left" | "center" | "right";

const ALIGN_CLASS: Record<CellAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right tabular-nums",
};

export interface TableProps extends React.ComponentProps<"table"> {
  /** "card": standalone elevated container; "embedded": crisp bordered table inside an existing panel/card */
  variant?: TableVariant;
  /** Compact vertical density for high-column analytics tables */
  compact?: boolean;
  /** Extra classes for the outer scrollable container */
  containerClassName?: string;
}

function Table({
  className,
  variant = "embedded",
  compact = false,
  containerClassName,
  ...props
}: TableProps) {
  return (
    <div
      data-slot="table-container"
      data-variant={variant}
      data-compact={compact ? "true" : undefined}
      className={cn(
        "mt-table-container relative w-full overflow-x-auto",
        variant === "card"
          ? "rounded-[var(--r)] bg-card shadow-sm ring-1 ring-border/70"
          : "rounded-[12px] bg-card ring-1 ring-border/75",
        containerClassName,
      )}
    >
      <table
        data-slot="table"
        className={cn(
          "mt-table w-full border-collapse caption-bottom text-[13px] leading-[1.45] text-foreground",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("mt-table-header bg-[#f7f8fa]/95 [&_tr]:border-b [&_tr]:border-border", className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-b-0", className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t border-border bg-[#f7f8fa]/70 font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({
  className,
  clickable = false,
  ...props
}: React.ComponentProps<"tr"> & { clickable?: boolean }) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "mt-table-row border-b border-border/80 transition-colors hover:bg-[#f3f7fd]/75 data-[state=selected]:bg-accent/50",
        clickable && "cursor-pointer",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({
  className,
  align = "left",
  ...props
}: React.ComponentProps<"th"> & { align?: CellAlign }) {
  return (
    <th
      data-slot="table-head"
      data-align={align}
      className={cn(
        "mt-table-head h-9.5 px-3.5 align-middle text-[11.5px] font-semibold tracking-[0.01em] whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0",
        ALIGN_CLASS[align],
        className,
      )}
      {...props}
    />
  );
}

function TableCell({
  className,
  align = "left",
  ...props
}: React.ComponentProps<"td"> & { align?: CellAlign }) {
  return (
    <td
      data-slot="table-cell"
      data-align={align}
      className={cn(
        "mt-table-cell px-3.5 py-2.5 align-middle whitespace-nowrap text-foreground/90 [&:has([role=checkbox])]:pr-0",
        ALIGN_CLASS[align],
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("py-2.5 text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
};
