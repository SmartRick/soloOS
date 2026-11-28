import { useMemo, type ReactNode } from "react";
import type {
  LibraryFolder,
  LibraryItem,
  LibraryProposal,
  LibraryProposalPatch,
} from "@maitian/shared";

const FIELD_LABELS: Record<keyof LibraryProposalPatch, string> = {
  title: "标题",
  angle: "创作角度",
  body: "正文",
  notes: "来源与备注",
  tags: "标签",
  status: "创作进度",
  folderId: "文件夹",
};

const STATUS_LABELS: Record<string, string> = {
  saved: "待整理",
  scripting: "创作中",
  used: "已完成",
  archived: "已归档",
};

type DiffRow = { type: "same" | "add" | "remove"; text: string };
type VisibleRow = DiffRow | { type: "gap"; count: number };

function diffLines(before: string, after: string): DiffRow[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length * b.length > 250_000) {
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix])
      prefix++;
    let endA = a.length - 1;
    let endB = b.length - 1;
    while (endA >= prefix && endB >= prefix && a[endA] === b[endB]) {
      endA--;
      endB--;
    }
    return [
      ...a.slice(0, prefix).map((text) => ({ type: "same" as const, text })),
      ...a
        .slice(prefix, endA + 1)
        .map((text) => ({ type: "remove" as const, text })),
      ...b
        .slice(prefix, endB + 1)
        .map((text) => ({ type: "add" as const, text })),
      ...a
        .slice(endA + 1)
        .map((text) => ({ type: "same" as const, text })),
    ];
  }

  const dp: Uint32Array[] = Array.from(
    { length: a.length + 1 },
    () => new Uint32Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i]![j] =
        a[i] === b[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      rows.push({ type: "same", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      rows.push({ type: "remove", text: a[i]! });
      i++;
    } else {
      rows.push({ type: "add", text: b[j]! });
      j++;
    }
  }
  while (i < a.length) {
    rows.push({ type: "remove", text: a[i]! });
    i++;
  }
  while (j < b.length) {
    rows.push({ type: "add", text: b[j]! });
    j++;
  }
  return rows;
}

function withHunks(rows: DiffRow[]): VisibleRow[] {
  const keep = new Set<number>();
  rows.forEach((row, index) => {
    if (row.type === "same") return;
    for (let cursor = index - 2; cursor <= index + 2; cursor++) {
      if (cursor >= 0 && cursor < rows.length) keep.add(cursor);
    }
  });
  if (!keep.size) return [];

  const output: VisibleRow[] = [];
  let index = 0;
  while (index < rows.length) {
    if (keep.has(index)) {
      output.push(rows[index]!);
      index++;
      continue;
    }
    let end = index;
    while (end < rows.length && !keep.has(end)) end++;
    output.push({ type: "gap", count: end - index });
    index = end;
  }
  return output;
}

function LineDiff({ before, after }: { before: string; after: string }) {
  const rows = useMemo(
    () => withHunks(diffLines(before, after)),
    [before, after],
  );
  if (!rows.length)
    return <p className="proposal-diff-empty">内容没有变化</p>;
  return (
    <div className="proposal-diff-lines">
      {rows.map((row, index) =>
        row.type === "gap" ? (
          <div className="proposal-diff-gap" key={`gap-${index}`}>
            … 省略 {row.count} 行
          </div>
        ) : (
          <div
            className={`proposal-diff-line ${row.type}`}
            key={`line-${index}`}
          >
            <span className="proposal-diff-sign">
              {row.type === "add" ? "+" : row.type === "remove" ? "−" : " "}
            </span>
            <span>{row.text || " "}</span>
          </div>
        ),
      )}
    </div>
  );
}

function ValueChange({ before, after }: { before: string; after: string }) {
  return (
    <div className="proposal-value-change">
      <span className="before">{before || "空"}</span>
      <span className="arrow">→</span>
      <span className="after">{after || "空"}</span>
    </div>
  );
}

function folderName(
  folderId: number | null | undefined,
  folders: LibraryFolder[],
): string {
  if (folderId == null) return "未分组";
  return folders.find((folder) => folder.id === folderId)?.name ?? "未知文件夹";
}

function charCount(value: string): string {
  return `${new Intl.NumberFormat("zh-CN").format(value.length)} 字`;
}

export function ProposalDiff({
  item,
  proposal,
  folders,
}: {
  item: LibraryItem;
  proposal: LibraryProposal;
  folders: LibraryFolder[];
}) {
  const entries = (
    Object.keys(proposal.patch) as Array<keyof LibraryProposalPatch>
  ).filter((key) => proposal.patch[key] !== undefined);

  if (!entries.length) return null;

  return (
    <div className="proposal-diff">
      {entries.map((key) => {
        const value = proposal.patch[key];
        const before = item[key];
        let body: ReactNode;
        let meta: string | undefined;

        if (key === "body" || key === "notes" || key === "angle") {
          const next = String(value ?? "");
          const previous = String(before ?? "");
          body = <LineDiff before={previous} after={next} />;
          if (key === "body" || key === "notes")
            meta = `${charCount(previous)} → ${charCount(next)}`;
        } else if (key === "title") {
          body = <LineDiff before={String(before ?? "")} after={String(value ?? "")} />;
        } else if (key === "tags") {
          body = (
            <ValueChange
              before={(before as string[]).join("、")}
              after={((value as string[]) ?? []).join("、")}
            />
          );
        } else if (key === "status") {
          body = (
            <ValueChange
              before={STATUS_LABELS[String(before)] ?? String(before)}
              after={STATUS_LABELS[String(value)] ?? String(value)}
            />
          );
        } else if (key === "folderId") {
          body = (
            <ValueChange
              before={folderName(before as number | null, folders)}
              after={folderName(value as number | null, folders)}
            />
          );
        } else {
          body = (
            <ValueChange before={String(before ?? "")} after={String(value ?? "")} />
          );
        }

        return (
          <section className="proposal-field" key={key}>
            <header>
              <strong>{FIELD_LABELS[key]}</strong>
              {meta ? <span>{meta}</span> : null}
            </header>
            {body}
          </section>
        );
      })}
    </div>
  );
}
