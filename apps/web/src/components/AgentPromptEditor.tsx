import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AgentReference, AgentReferenceType } from "@maitian/shared";
import {
  EditorContent,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  mergeAttributes,
  useEditor,
  type Editor,
  type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import {
  AtIcon,
  FilmSlateIcon,
  FireIcon,
  LightbulbIcon,
  NotePencilIcon,
  UsersThreeIcon,
  VideoCameraIcon,
  XIcon,
} from "@phosphor-icons/react";
import { api, type AgentReferenceCandidate } from "../api";

export const REFERENCE_TYPE_META: Record<
  AgentReferenceType,
  {
    label: string;
    short: string;
    icon: typeof NotePencilIcon;
  }
> = {
  library: { label: "内容库", short: "内容库", icon: NotePencilIcon },
  account_work: { label: "历史作品", short: "历史作品", icon: VideoCameraIcon },
  episode: { label: "发布期数", short: "期数", icon: FilmSlateIcon },
  benchmark: { label: "对标账号", short: "对标", icon: UsersThreeIcon },
  post: { label: "情报作品", short: "情报", icon: FireIcon },
  insight: { label: "创作洞察", short: "洞察", icon: LightbulbIcon },
};

const TAB_ORDER: Array<{ id: "all" | AgentReferenceType; label: string }> = [
  { id: "all", label: "全部" },
  { id: "library", label: "内容库" },
  { id: "account_work", label: "历史作品" },
  { id: "episode", label: "发布期数" },
  { id: "benchmark", label: "对标账号" },
  { id: "post", label: "情报作品" },
  { id: "insight", label: "洞察" },
];

function isValidRefType(value: unknown): value is AgentReferenceType {
  return typeof value === "string" && value in REFERENCE_TYPE_META;
}

function ReferenceChipView({ node, selected, deleteNode }: NodeViewProps) {
  const refType: AgentReferenceType = isValidRefType(node.attrs.refType)
    ? node.attrs.refType
    : "library";
  const label = String(node.attrs.label || node.attrs.refId || "引用");
  const meta = String(node.attrs.meta || "");
  const typeInfo = REFERENCE_TYPE_META[refType];
  const Icon = typeInfo.icon;

  return (
    <NodeViewWrapper
      as="span"
      className={`agent-ref-pill is-${refType}${selected ? " is-selected" : ""}`}
      contentEditable={false}
      data-agent-ref={refType}
      title={`${typeInfo.label} · ${label}${meta ? `（${meta}）` : ""}（不可编辑，可整块删除）`}
    >
      <Icon size={12} weight="duotone" className="agent-ref-pill-icon" />
      <span className="agent-ref-pill-label">{label}</span>
      <button
        type="button"
        className="agent-ref-pill-rm"
        tabIndex={-1}
        aria-label={`移除引用：${label}`}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          deleteNode();
        }}
      >
        <XIcon size={10} weight="bold" />
      </button>
    </NodeViewWrapper>
  );
}

const ReferenceChipNode = Node.create({
  name: "referenceChip",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      refType: {
        default: "library",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-ref-type") || "library",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-ref-type": String(attrs.refType || "library"),
        }),
      },
      refId: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-ref-id") || "",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-ref-id": String(attrs.refId || ""),
        }),
      },
      label: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-ref-label") || "",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-ref-label": String(attrs.label || ""),
        }),
      },
      meta: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-ref-meta") || "",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-ref-meta": String(attrs.meta || ""),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-agent-ref]" }];
  },

  renderHTML({ HTMLAttributes }) {
    const label = String(HTMLAttributes["data-ref-label"] || "");
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-agent-ref": "true",
        contenteditable: "false",
      }),
      `@${label}`,
    ];
  },

  renderText({ node }) {
    return `@${String(node.attrs.label || node.attrs.refId || "")}`;
  },

  addNodeView() {
    return ReactNodeViewRenderer(ReferenceChipView);
  },
});

export interface PromptPayload {
  text: string;
  references: AgentReference[];
}

export function extractPromptPayload(editor: Editor): PromptPayload {
  const lines: string[] = [];
  const references: AgentReference[] = [];
  const seen = new Set<string>();

  editor.state.doc.forEach((block) => {
    let line = "";
    block.forEach((child) => {
      if (child.isText) {
        line += child.text ?? "";
      } else if (child.type.name === "hardBreak") {
        line += "\n";
      } else if (child.type.name === "referenceChip") {
        const refType: AgentReferenceType = isValidRefType(child.attrs.refType)
          ? child.attrs.refType
          : "library";
        const refId = String(child.attrs.refId || "");
        const label = String(child.attrs.label || refId);
        const meta = String(child.attrs.meta || "");
        if (refId) {
          const key = `${refType}:${refId}`;
          if (!seen.has(key)) {
            seen.add(key);
            references.push({
              type: refType,
              id: refId,
              label,
              ...(meta ? { meta } : {}),
            });
          }
        }
        const needLeadingSpace =
          line.length > 0 && !/[\s(\[【（,，。！？；：、]$/.test(line);
        line += `${needLeadingSpace ? " " : ""}@${label}`;
      }
    });
    lines.push(line);
  });

  return {
    text: lines.join("\n").replace(/[ \t]+\n/g, "\n").trim(),
    references,
  };
}

interface TriggerState {
  mode: "typing" | "button";
  from: number;
  to: number;
  query: string;
}

function detectAtTrigger(editor: Editor): TriggerState | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;

  // 只扫描当前光标前、最后一个非文本 inline 节点（如已有引用块）之后的纯文本
  let tailText = "";
  let scanned = 0;
  const targetOffset = $from.parentOffset;
  $from.parent.forEach((child) => {
    if (scanned >= targetOffset) return;
    const end = scanned + child.nodeSize;
    if (child.isText) {
      const sliceEnd = Math.min(targetOffset, end) - scanned;
      tailText += (child.text ?? "").slice(0, sliceEnd);
    } else {
      tailText = "";
    }
    scanned = end;
  });

  const match = /(?:^|[^a-zA-Z0-9._%+-])@([^\s@]{0,40})$/.exec(tailText);
  if (!match) return null;
  const query = match[1] ?? "";
  const to = selection.from;
  const from = to - query.length - 1;
  if (from < 0) return null;
  return { mode: "typing", from, to, query };
}

export interface AgentPromptEditorHandle {
  clear: () => void;
  focus: () => void;
  openPicker: () => void;
  setPlainText: (text: string) => void;
  insertReference: (reference: AgentReference) => void;
  getPayload: () => PromptPayload;
}

export const AgentPromptEditor = forwardRef<
  AgentPromptEditorHandle,
  {
    personaId: string;
    placeholder?: string;
    disabled?: boolean;
    onChange?: (payload: PromptPayload) => void;
    onSubmit: (payload: PromptPayload) => void;
    onPasteImages?: (files: File[]) => void;
  }
>(function AgentPromptEditor(
  { personaId, placeholder, disabled = false, onChange, onSubmit, onPasteImages },
  ref,
) {
  const [candidates, setCandidates] = useState<AgentReferenceCandidate[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(false);
  const [trigger, setTrigger] = useState<TriggerState | null>(null);
  const [activeTab, setActiveTab] = useState<"all" | AgentReferenceType>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [buttonFilter, setButtonFilter] = useState("");
  const lastFetchedRef = useRef(0);
  const composingRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);

  const loadCandidates = useCallback(
    async (force = false) => {
      if (!force && Date.now() - lastFetchedRef.current < 15_000) return;
      lastFetchedRef.current = Date.now();
      setLoadingRefs(true);
      try {
        const res = await api.agentReferences(personaId, { limit: 260 });
        setCandidates(res.items);
      } catch {
        // Keep whatever references are already cached.
      } finally {
        setLoadingRefs(false);
      }
    },
    [personaId],
  );

  useEffect(() => {
    lastFetchedRef.current = 0;
    setCandidates([]);
    setTrigger(null);
    void loadCandidates(true);
  }, [personaId, loadCandidates]);

  const query = (
    trigger?.mode === "button" ? buttonFilter : (trigger?.query ?? "")
  )
    .trim()
    .toLowerCase();

  const matchedByQuery = useMemo(() => {
    if (!query) return candidates;
    return candidates.filter((item) =>
      `${item.label} ${item.description} ${item.meta} ${REFERENCE_TYPE_META[item.type].label}`
        .toLowerCase()
        .includes(query),
    );
  }, [candidates, query]);

  const counts = useMemo(() => {
    const map: Record<"all" | AgentReferenceType, number> = {
      all: matchedByQuery.length,
      library: 0,
      account_work: 0,
      episode: 0,
      benchmark: 0,
      post: 0,
      insight: 0,
    };
    for (const item of matchedByQuery) map[item.type] += 1;
    return map;
  }, [matchedByQuery]);

  const visibleItems = useMemo(() => {
    const rows =
      activeTab === "all"
        ? matchedByQuery
        : matchedByQuery.filter((item) => item.type === activeTab);
    return rows.slice(0, 60);
  }, [matchedByQuery, activeTab]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, activeTab, trigger !== null]);

  useEffect(() => {
    if (!trigger || !listRef.current) return;
    const node = listRef.current.querySelector<HTMLElement>(
      `[data-ref-idx="${activeIndex}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, trigger]);

  const triggerRef = useRef<TriggerState | null>(null);
  triggerRef.current = trigger;
  const visibleItemsRef = useRef<AgentReferenceCandidate[]>([]);
  visibleItemsRef.current = visibleItems;
  const activeIndexRef = useRef(0);
  activeIndexRef.current = activeIndex;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onPasteImagesRef = useRef(onPasteImages);
  onPasteImagesRef.current = onPasteImages;
  const editorRef = useRef<Editor | null>(null);
  const pendingPlainTextRef = useRef<string | null>(null);

  const insertCandidate = useCallback((item: AgentReferenceCandidate) => {
    const editor = editorRef.current;
    if (!editor) return;
    const currentTrigger = triggerRef.current;
    const from =
      currentTrigger?.mode === "typing"
        ? currentTrigger.from
        : editor.state.selection.from;
    const to =
      currentTrigger?.mode === "typing"
        ? currentTrigger.to
        : editor.state.selection.to;

    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, [
        {
          type: "referenceChip",
          attrs: {
            refType: item.type,
            refId: item.id,
            label: item.label,
            meta: item.meta,
          },
        },
        { type: "text", text: " " },
      ])
      .run();

    setTrigger(null);
    setButtonFilter("");
    setActiveTab("all");
  }, []);

  const insertCandidateRef = useRef(insertCandidate);
  insertCandidateRef.current = insertCandidate;

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        bold: false,
        italic: false,
        strike: false,
        code: false,
        codeBlock: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        heading: false,
        horizontalRule: false,
      }),
      Placeholder.configure({
        placeholder:
          placeholder ||
          "描述你的问题，输入 @ 引用内容库、历史作品、发布期数或对标，也支持粘贴截图…",
      }),
      ReferenceChipNode,
    ],
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "给麦田 AI 发消息",
      },
      handleDOMEvents: {
        compositionstart: () => {
          composingRef.current = true;
          return false;
        },
        compositionend: (view) => {
          composingRef.current = false;
          requestAnimationFrame(() => {
            const inst = editorRef.current;
            if (!inst || view.isDestroyed) return;
            const found = detectAtTrigger(inst);
            if (found) {
              setTrigger(found);
              void loadCandidates(false);
            }
          });
          return false;
        },
      },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])].filter((file) =>
          /^image\/(png|jpe?g|webp)$/i.test(file.type),
        );
        if (files.length && onPasteImagesRef.current) {
          event.preventDefault();
          onPasteImagesRef.current(files);
          return true;
        }
        return false;
      },
      handleKeyDown: (view, event) => {
        if (composingRef.current || event.isComposing) return false;

        // 1. 原子引用块整块删除：Backspace / Delete 紧贴引用块时一步删掉整块
        if (event.key === "Backspace" && view.state.selection.empty) {
          const { $from, from } = view.state.selection;
          const before = $from.nodeBefore;
          if (before && before.type.name === "referenceChip") {
            event.preventDefault();
            view.dispatch(view.state.tr.delete(from - before.nodeSize, from));
            return true;
          }
        }
        if (event.key === "Delete" && view.state.selection.empty) {
          const { $from, from } = view.state.selection;
          const after = $from.nodeAfter;
          if (after && after.type.name === "referenceChip") {
            event.preventDefault();
            view.dispatch(view.state.tr.delete(from, from + after.nodeSize));
            return true;
          }
        }

        // 2. @ 引用浮层键盘导航
        const currentTrigger = triggerRef.current;
        if (currentTrigger) {
          const items = visibleItemsRef.current;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            if (items.length) {
              setActiveIndex((idx) => (idx + 1) % items.length);
            }
            return true;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            if (items.length) {
              setActiveIndex((idx) => (idx - 1 + items.length) % items.length);
            }
            return true;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setTrigger(null);
            setButtonFilter("");
            return true;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            const chosen = items[activeIndexRef.current];
            if (chosen) {
              event.preventDefault();
              insertCandidateRef.current(chosen);
              return true;
            }
          }
        }

        // 3. Enter 发送 / Shift+Enter 换行
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          const inst = editorRef.current;
          if (inst) {
            onSubmitRef.current(extractPromptPayload(inst));
          }
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor: inst }) => {
      if (pendingPlainTextRef.current !== null) {
        const queued = pendingPlainTextRef.current;
        pendingPlainTextRef.current = null;
        const paragraphs = queued.split(/\r?\n/).map((line) => ({
          type: "paragraph",
          content: line ? [{ type: "text", text: line }] : [],
        }));
        inst.commands.setContent(
          { type: "doc", content: paragraphs.length ? paragraphs : [{ type: "paragraph" }] },
          { emitUpdate: true },
        );
      }
    },
    onUpdate: ({ editor: inst }) => {
      onChangeRef.current?.(extractPromptPayload(inst));
      if (composingRef.current) return;
      const found = detectAtTrigger(inst);
      if (found) {
        if (!triggerRef.current) void loadCandidates(false);
        setTrigger(found);
      } else if (triggerRef.current?.mode === "typing") {
        setTrigger(null);
      }
    },
    onSelectionUpdate: ({ editor: inst }) => {
      if (composingRef.current) return;
      if (triggerRef.current?.mode === "typing") {
        const found = detectAtTrigger(inst);
        setTrigger(found);
      }
    },
  });

  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    if (!trigger) return;
    const onPointerDown = (event: PointerEvent) => {
      if (shellRef.current && !shellRef.current.contains(event.target as globalThis.Node)) {
        setTrigger(null);
        setButtonFilter("");
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [trigger]);

  useImperativeHandle(
    ref,
    () => ({
      clear: () => {
        editor?.commands.clearContent(true);
        setTrigger(null);
        setButtonFilter("");
        onChangeRef.current?.({ text: "", references: [] });
      },
      focus: () => {
        editor?.commands.focus("end");
      },
      openPicker: () => {
        if (!editor || disabled) return;
        editor.commands.focus();
        setButtonFilter("");
        setActiveTab("all");
        setTrigger({
          mode: "button",
          from: editor.state.selection.from,
          to: editor.state.selection.to,
          query: "",
        });
        void loadCandidates(false);
      },
      setPlainText: (text: string) => {
        if (!editor) {
          pendingPlainTextRef.current = text;
          return;
        }
        pendingPlainTextRef.current = null;
        const paragraphs = text.split(/\r?\n/).map((line) => ({
          type: "paragraph",
          content: line ? [{ type: "text", text: line }] : [],
        }));
        editor.commands.setContent(
          { type: "doc", content: paragraphs.length ? paragraphs : [{ type: "paragraph" }] },
          { emitUpdate: true },
        );
        editor.commands.focus("end");
      },
      insertReference: (reference: AgentReference) => {
        if (!editor || disabled) return;
        editor
          .chain()
          .focus("end")
          .insertContent([
            {
              type: "referenceChip",
              attrs: {
                refType: reference.type,
                refId: reference.id,
                label: reference.label || reference.id,
                meta: reference.meta || "",
              },
            },
            { type: "text", text: " " },
          ])
          .run();
      },
      getPayload: () =>
        editor ? extractPromptPayload(editor) : { text: "", references: [] },
    }),
    [editor, disabled, loadCandidates],
  );

  return (
    <div ref={shellRef} style={{ position: "relative" }}>
      {trigger ? (
        <div
          className="agent-ref-popover"
          role="listbox"
          aria-label="选择要引用的内容"
        >
          <div className="agent-ref-popover-head">
            {TAB_ORDER.map((tab) => {
              const count = counts[tab.id];
              const isOn = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`agent-ref-tab${isOn ? " is-on" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setActiveTab(tab.id);
                  }}
                >
                  {tab.label}
                  <b>{count}</b>
                </button>
              );
            })}
          </div>
          {trigger.mode === "button" ? (
            <div style={{ padding: "6px 8px 0" }}>
              <input
                autoFocus
                type="search"
                className="ops-form-input"
                style={{ height: 30, fontSize: 12, padding: "4px 10px" }}
                placeholder="搜索内容库、历史作品、期数、对标或洞察…"
                value={buttonFilter}
                onChange={(e) => setButtonFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setTrigger(null);
                    setButtonFilter("");
                    editor?.commands.focus();
                  } else if (e.key === "ArrowDown" && visibleItems.length) {
                    e.preventDefault();
                    setActiveIndex((idx) => (idx + 1) % visibleItems.length);
                  } else if (e.key === "ArrowUp" && visibleItems.length) {
                    e.preventDefault();
                    setActiveIndex(
                      (idx) => (idx - 1 + visibleItems.length) % visibleItems.length,
                    );
                  } else if (e.key === "Enter" && visibleItems[activeIndex]) {
                    e.preventDefault();
                    insertCandidate(visibleItems[activeIndex]!);
                  }
                }}
              />
            </div>
          ) : null}
          <div className="agent-ref-popover-list" ref={listRef}>
            {visibleItems.length ? (
              visibleItems.map((item, idx) => {
                const info = REFERENCE_TYPE_META[item.type];
                const Icon = info.icon;
                return (
                  <button
                    key={`${item.type}:${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    data-ref-idx={idx}
                    className={`agent-ref-item${idx === activeIndex ? " is-active" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      insertCandidate(item);
                    }}
                  >
                    <span className={`agent-ref-item-icon is-${item.type}`}>
                      <Icon size={14} weight="duotone" />
                    </span>
                    <span className="agent-ref-item-copy">
                      <strong>{item.label}</strong>
                      <small>{item.description}</small>
                    </span>
                    <span className="agent-ref-item-badge">{info.short}</span>
                  </button>
                );
              })
            ) : (
              <div className="agent-mention-empty">
                <AtIcon size={16} />
                {loadingRefs
                  ? "正在加载可引用内容…"
                  : activeTab === "account_work"
                    ? "暂无已同步的历史作品，可先在「系统与集成 → 平台账号与登录」同步"
                    : "没有匹配的可引用内容"}
              </div>
            )}
          </div>
          <div className="agent-ref-popover-foot">
            <span>↑↓ 选择 · Enter 插入 · Esc 关闭</span>
            <span>插入后为整块引用，按退格键整块删除</span>
          </div>
        </div>
      ) : null}

      <div
        className="agent-prompt-editor"
        onClick={() => editor?.commands.focus()}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ReadonlyRefPill({ reference }: { reference: AgentReference }) {
  const info = REFERENCE_TYPE_META[reference.type] ?? REFERENCE_TYPE_META.library;
  const Icon = info.icon;
  const label = reference.label || reference.id;
  return (
    <span
      className={`agent-ref-pill is-readonly is-${reference.type}`}
      title={`${info.label} · ${label}${reference.meta ? `（${reference.meta}）` : ""}`}
    >
      <Icon size={12} weight="duotone" className="agent-ref-pill-icon" />
      <span className="agent-ref-pill-label">{label}</span>
    </span>
  );
}

/**
 * 在已发送的用户气泡中，把 `@标签` 还原渲染为内联只读引用块。
 */
export function UserMessageWithRefs({
  text,
  references,
}: {
  text: string;
  references?: AgentReference[];
}) {
  if (!references?.length) {
    return <div className="agent-user-text">{text}</div>;
  }

  const labelled = references
    .filter((ref) => Boolean(ref.label?.trim()))
    .sort((a, b) => (b.label?.length ?? 0) - (a.label?.length ?? 0));
  const used = new Set<string>();
  const nodes: ReactNode[] = [];

  if (labelled.length) {
    const tokenToRef = new Map<string, AgentReference>();
    const patterns: string[] = [];
    for (const ref of labelled) {
      const token = `@${ref.label!.trim()}`;
      if (!tokenToRef.has(token)) {
        tokenToRef.set(token, ref);
        patterns.push(escapeRegExp(token));
      }
    }
    const regex = new RegExp(`(${patterns.join("|")})`, "g");
    const parts = text.split(regex);
    parts.forEach((part, index) => {
      const hit = tokenToRef.get(part);
      if (hit) {
        used.add(`${hit.type}:${hit.id}`);
        nodes.push(<ReadonlyRefPill key={`r-${index}`} reference={hit} />);
      } else if (part) {
        nodes.push(part);
      }
    });
  } else {
    nodes.push(text);
  }

  const extras = references.filter((ref) => !used.has(`${ref.type}:${ref.id}`));

  return (
    <div className="agent-user-text">
      {nodes}
      {extras.length ? (
        <div className="agent-user-extra-refs">
          {extras.map((ref) => (
            <ReadonlyRefPill key={`${ref.type}:${ref.id}`} reference={ref} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
