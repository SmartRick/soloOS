import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { CharacterCount, Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  CheckIcon,
  CheckSquareIcon,
  CircleNotchIcon,
  CodeBlockIcon,
  CodeIcon,
  CopyIcon,
  ImageIcon,
  LinkBreakIcon,
  LinkIcon,
  ListBulletsIcon,
  ListNumbersIcon,
  MinusIcon,
  QuotesIcon,
  TextBIcon,
  TextHOneIcon,
  TextHThreeIcon,
  TextHTwoIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  XIcon,
} from "@phosphor-icons/react";

const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("读取图片失败"));
    };
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

function isSafeUrl(raw: string, allowRelativeApi = false): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (allowRelativeApi && value.startsWith("/api/")) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function looksLikeMarkdown(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    /^#{1,6}\s+\S/m.test(trimmed) ||
    /^[-*+]\s+(\[[ xX]\]\s+)?\S/m.test(trimmed) ||
    /^\d+\.\s+\S/m.test(trimmed) ||
    /^>\s+\S/m.test(trimmed) ||
    /^```/m.test(trimmed) ||
    /^(\*{3,}|-{3,}|_{3,})$/m.test(trimmed) ||
    /\*\*[^*\n]+\*\*/.test(trimmed) ||
    /~~[^~\n]+~~/.test(trimmed) ||
    /!\[[^\]]*\]\([^)\s]+\)/.test(trimmed) ||
    /\[[^\]]+\]\(https?:\/\/[^)\s]+\)/.test(trimmed)
  );
}

export function extractFirstMarkdownImage(markdown: string): string {
  if (!markdown) return "";
  const match = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(markdown);
  const candidate = match?.[1]?.trim() ?? "";
  return isSafeUrl(candidate, true) ? candidate : "";
}

export function stripMarkdownToPlainText(markdown: string): string {
  if (!markdown) return "";
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/```[\s\S]*?```/g, (block) =>
      block.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, ""),
    )
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt: string) =>
      alt.trim() ? `[图片:${alt.trim()}]` : "[图片]",
    )
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, "")
    .replace(/(\*\*|__|~~)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface MarkdownEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  compact?: boolean;
  fillHeight?: boolean;
  disabled?: boolean;
  maxLength?: number;
  ariaLabel?: string;
  onUploadImage?: (dataUrl: string, name: string) => Promise<{ url: string; name?: string }>;
}

export function MarkdownEditor({
  value,
  onChange,
  placeholder = "直接输入文字，支持 # 标题、**加粗**、- 列表、- [ ] 待办、> 引用，也可直接粘贴或拖拽图片…",
  compact = false,
  fillHeight = false,
  disabled = false,
  maxLength = 200_000,
  ariaLabel = "Markdown 编辑器",
  onUploadImage,
}: MarkdownEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastEmittedRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onUploadRef = useRef(onUploadImage);
  onChangeRef.current = onChange;
  onUploadRef.current = onUploadImage;

  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const [inlinePrompt, setInlinePrompt] = useState<
    { kind: "link" | "image"; url: string; alt?: string } | null
  >(null);
  const [, forceToolbarTick] = useState(0);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            target: "_blank",
          },
        },
      }),
      Image.configure({
        inline: false,
        allowBase64: false,
        HTMLAttributes: {
          class: "md-editor-image",
          loading: "lazy",
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder }),
      CharacterCount.configure({ limit: maxLength }),
      Markdown.configure({
        markedOptions: {
          gfm: true,
          breaks: true,
        },
      }),
    ],
    content: value || "",
    contentType: "markdown",
    editable: !disabled,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "md-editor-prose",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": ariaLabel,
      },
      handlePaste: (view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const imageFiles = Array.from(clipboard.files ?? []).filter((file) =>
          file.type.startsWith("image/"),
        );
        if (imageFiles.length > 0) {
          event.preventDefault();
          void insertImageFilesRef.current(imageFiles);
          return true;
        }
        const html = clipboard.getData("text/html");
        const plain = clipboard.getData("text/plain");
        if (!html && plain && looksLikeMarkdown(plain)) {
          event.preventDefault();
          const current = editorRef.current;
          if (current) {
            current.commands.insertContent(plain, { contentType: "markdown" });
            return true;
          }
          // Fallback: let ProseMirror insert plain text if editor ref unavailable
          view.dispatch(view.state.tr.insertText(plain));
          return true;
        }
        return false;
      },
      handleDrop: (view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
          file.type.startsWith("image/"),
        );
        if (files.length === 0) return false;
        event.preventDefault();
        setDragging(false);
        const coords = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        void insertImageFilesRef.current(files, coords?.pos);
        return true;
      },
    },
    onUpdate: ({ editor: instance }) => {
      const next = instance.isEmpty ? "" : instance.getMarkdown();
      if (next === lastEmittedRef.current) return;
      lastEmittedRef.current = next;
      onChangeRef.current(next);
    },
    onSelectionUpdate: () => {
      forceToolbarTick((n) => (n + 1) % 10000);
    },
    onTransaction: () => {
      forceToolbarTick((n) => (n + 1) % 10000);
    },
  });

  const editorRef = useRef(editor);
  editorRef.current = editor;

  const insertImageFiles = useCallback(
    async (files: File[], dropPos?: number) => {
      const current = editorRef.current;
      const uploader = onUploadRef.current;
      if (!current || disabled) return;
      if (!uploader) {
        setUploadError("当前未开启本地图片上传，请先选择创作画像或改用图片链接。");
        return;
      }
      setUploadError("");
      for (const file of files) {
        const mime = file.type.toLowerCase();
        if (!ALLOWED_IMAGE_MIME.has(mime)) {
          setUploadError("只支持 PNG / JPEG / WebP / GIF 格式图片。");
          continue;
        }
        if (file.size > MAX_IMAGE_BYTES) {
          setUploadError(`「${file.name || "图片"}」超过 8 MB 上限，请压缩后再插入。`);
          continue;
        }
        setUploadingCount((count) => count + 1);
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const uploaded = await uploader(dataUrl, file.name || "image");
          const alt = (file.name || uploaded.name || "图片").replace(
            /\.[^.]+$/,
            "",
          );
          if (!current.isDestroyed) {
            if (typeof dropPos === "number") {
              current
                .chain()
                .focus()
                .insertContentAt(dropPos, {
                  type: "image",
                  attrs: { src: uploaded.url, alt },
                })
                .run();
              dropPos = undefined;
            } else {
              current
                .chain()
                .focus()
                .setImage({ src: uploaded.url, alt })
                .run();
            }
          }
        } catch (reason) {
          setUploadError(
            reason instanceof Error ? reason.message : "图片上传失败",
          );
        } finally {
          setUploadingCount((count) => Math.max(0, count - 1));
        }
      }
    },
    [disabled],
  );

  const insertImageFilesRef = useRef(insertImageFiles);
  insertImageFilesRef.current = insertImageFiles;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    editor.commands.setContent(value || "", {
      contentType: "markdown",
      emitUpdate: false,
    });
  }, [editor, value]);

  const onFilePick = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (picked.length > 0) void insertImageFiles(picked);
  };

  const openLinkPrompt = () => {
    if (!editor) return;
    const prev = (editor.getAttributes("link").href as string | undefined) ?? "";
    setInlinePrompt((curr) =>
      curr?.kind === "link" ? null : { kind: "link", url: prev },
    );
  };

  const openImageUrlPrompt = () => {
    setInlinePrompt((curr) =>
      curr?.kind === "image" ? null : { kind: "image", url: "", alt: "" },
    );
  };

  const submitPrompt = () => {
    if (!editor || !inlinePrompt) return;
    const raw = inlinePrompt.url.trim();
    if (inlinePrompt.kind === "link") {
      if (!raw) {
        editor.chain().focus().extendMarkRange("link").unsetLink().run();
        setInlinePrompt(null);
        return;
      }
      if (!isSafeUrl(raw, false)) {
        setUploadError("请输入以 http:// 或 https:// 开头的有效链接。");
        return;
      }
      setUploadError("");
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href: raw })
        .run();
      setInlinePrompt(null);
      return;
    }
    if (!isSafeUrl(raw, true)) {
      setUploadError("请输入有效的 http(s) 图片链接或 /api/ 本地图片路径。");
      return;
    }
    setUploadError("");
    editor
      .chain()
      .focus()
      .setImage({ src: raw, alt: inlinePrompt.alt?.trim() || "图片" })
      .run();
    setInlinePrompt(null);
  };

  const copyMarkdown = async () => {
    if (!editor) return;
    const md = editor.isEmpty ? "" : editor.getMarkdown();
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setUploadError("复制失败，请检查浏览器剪贴板权限。");
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    const hasFile = Array.from(event.dataTransfer?.types ?? []).includes("Files");
    if (hasFile) {
      event.preventDefault();
      if (!dragging) setDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragging(false);
    }
  };

  const chars = editor?.storage.characterCount?.characters() ?? value.length;

  return (
    <div
      className={`md-editor${compact ? " is-compact" : ""}${fillHeight ? " is-fill" : ""}${dragging ? " is-dragging" : ""}${disabled ? " is-disabled" : ""}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={() => setDragging(false)}
    >
      <div className="md-editor-toolbar" role="toolbar" aria-label="文本格式工具栏">
        <div className="md-tb-group">
          <button
            type="button"
            className="md-tb-btn"
            title="撤销 (Ctrl+Z)"
            disabled={disabled || !editor?.can().undo()}
            onClick={() => editor?.chain().focus().undo().run()}
          >
            <ArrowCounterClockwiseIcon size={15} />
          </button>
          <button
            type="button"
            className="md-tb-btn"
            title="重做 (Ctrl+Y)"
            disabled={disabled || !editor?.can().redo()}
            onClick={() => editor?.chain().focus().redo().run()}
          >
            <ArrowClockwiseIcon size={15} />
          </button>
        </div>

        <span className="md-tb-sep" aria-hidden="true" />

        <div className="md-tb-group">
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("heading", { level: 1 }) ? " is-active" : ""}`}
            title="一级标题 (# )"
            disabled={disabled}
            onClick={() =>
              editor?.chain().focus().toggleHeading({ level: 1 }).run()
            }
          >
            <TextHOneIcon size={15} />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("heading", { level: 2 }) ? " is-active" : ""}`}
            title="二级标题 (## )"
            disabled={disabled}
            onClick={() =>
              editor?.chain().focus().toggleHeading({ level: 2 }).run()
            }
          >
            <TextHTwoIcon size={15} />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("heading", { level: 3 }) ? " is-active" : ""}`}
            title="三级标题 (### )"
            disabled={disabled}
            onClick={() =>
              editor?.chain().focus().toggleHeading({ level: 3 }).run()
            }
          >
            <TextHThreeIcon size={15} />
          </button>
        </div>

        <span className="md-tb-sep" aria-hidden="true" />

        <div className="md-tb-group">
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("bold") ? " is-active" : ""}`}
            title="加粗 (**文字**)"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            <TextBIcon size={15} weight="bold" />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("italic") ? " is-active" : ""}`}
            title="斜体 (*文字*)"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            <TextItalicIcon size={15} />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("strike") ? " is-active" : ""}`}
            title="删除线 (~~文字~~)"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
          >
            <TextStrikethroughIcon size={15} />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("code") ? " is-active" : ""}`}
            title="行内代码 (`code`)"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleCode().run()}
          >
            <CodeIcon size={15} />
          </button>
        </div>

        <span className="md-tb-sep" aria-hidden="true" />

        <div className="md-tb-group">
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("bulletList") ? " is-active" : ""}`}
            title="无序列表 (- )"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            <ListBulletsIcon size={15} />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("orderedList") ? " is-active" : ""}`}
            title="有序列表 (1. )"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            <ListNumbersIcon size={15} />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("taskList") ? " is-active" : ""}`}
            title="待办清单 (- [ ] )"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleTaskList().run()}
          >
            <CheckSquareIcon size={15} />
          </button>
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("blockquote") ? " is-active" : ""}`}
            title="引用 (> )"
            disabled={disabled}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          >
            <QuotesIcon size={15} />
          </button>
          {!compact ? (
            <>
              <button
                type="button"
                className={`md-tb-btn${editor?.isActive("codeBlock") ? " is-active" : ""}`}
                title="代码块 (```)"
                disabled={disabled}
                onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
              >
                <CodeBlockIcon size={15} />
              </button>
              <button
                type="button"
                className="md-tb-btn"
                title="分割线 (---)"
                disabled={disabled}
                onClick={() =>
                  editor?.chain().focus().setHorizontalRule().run()
                }
              >
                <MinusIcon size={15} />
              </button>
            </>
          ) : null}
        </div>

        <span className="md-tb-sep" aria-hidden="true" />

        <div className="md-tb-group">
          <button
            type="button"
            className={`md-tb-btn${editor?.isActive("link") || inlinePrompt?.kind === "link" ? " is-active" : ""}`}
            title="插入或编辑链接"
            disabled={disabled}
            onClick={openLinkPrompt}
          >
            <LinkIcon size={15} />
          </button>
          {editor?.isActive("link") ? (
            <button
              type="button"
              className="md-tb-btn"
              title="移除链接"
              disabled={disabled}
              onClick={() =>
                editor.chain().focus().extendMarkRange("link").unsetLink().run()
              }
            >
              <LinkBreakIcon size={15} />
            </button>
          ) : null}
          {onUploadImage ? (
            <button
              type="button"
              className="md-tb-btn md-tb-btn-label"
              title="上传本地图片（也支持直接 Ctrl+V 粘贴或拖拽）"
              disabled={disabled || uploadingCount > 0}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploadingCount > 0 ? (
                <CircleNotchIcon size={15} className="is-spinning" />
              ) : (
                <ImageIcon size={15} />
              )}
              <span>{uploadingCount > 0 ? "上传中…" : "插图"}</span>
            </button>
          ) : null}
          <button
            type="button"
            className={`md-tb-btn md-tb-btn-text${inlinePrompt?.kind === "image" ? " is-active" : ""}`}
            title="通过 URL 插入网络图片"
            disabled={disabled}
            onClick={openImageUrlPrompt}
          >
            图链
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          hidden
          onChange={onFilePick}
        />
      </div>

      {inlinePrompt ? (
        <div className="md-editor-prompt">
          <input
            type="url"
            autoFocus
            className="ops-form-input md-prompt-input"
            placeholder={
              inlinePrompt.kind === "link"
                ? "输入链接地址，如 https://example.com"
                : "输入图片地址，如 https://.../cover.png"
            }
            value={inlinePrompt.url}
            onChange={(event) =>
              setInlinePrompt((prev) =>
                prev ? { ...prev, url: event.target.value } : null,
              )
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submitPrompt();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setInlinePrompt(null);
              }
            }}
          />
          {inlinePrompt.kind === "image" ? (
            <input
              type="text"
              className="ops-form-input md-prompt-alt"
              placeholder="图片说明（可选）"
              value={inlinePrompt.alt ?? ""}
              onChange={(event) =>
                setInlinePrompt((prev) =>
                  prev ? { ...prev, alt: event.target.value } : null,
                )
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitPrompt();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setInlinePrompt(null);
                }
              }}
            />
          ) : null}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={submitPrompt}
          >
            确定
          </button>
          <button
            type="button"
            className="md-tb-btn"
            title="取消"
            onClick={() => setInlinePrompt(null)}
          >
            <XIcon size={14} />
          </button>
        </div>
      ) : null}

      <div
        className="md-editor-surface"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            editor?.chain().focus("end").run();
          }
        }}
      >
        <EditorContent editor={editor} />
        {dragging ? (
          <div className="md-editor-drop-hint" aria-hidden="true">
            <ImageIcon size={24} weight="duotone" />
            <span>松开鼠标插入图片</span>
          </div>
        ) : null}
      </div>

      <div className="md-editor-footer">
        <span className="md-editor-status">
          {uploadError ? (
            <span className="md-editor-err">{uploadError}</span>
          ) : (
            <span>
              {chars.toLocaleString("en-US")} 字
              {!compact
                ? " · 所见即所得 Markdown · 支持直接粘贴 / 拖拽图片"
                : " · 支持粘贴图片"}
            </span>
          )}
        </span>
        {!compact ? (
          <button
            type="button"
            className="md-tb-copy"
            onClick={() => void copyMarkdown()}
            title="复制为原始 Markdown 文本"
          >
            {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            <span>{copied ? "已复制 MD" : "复制 MD"}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
