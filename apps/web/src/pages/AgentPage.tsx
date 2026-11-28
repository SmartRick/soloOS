import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type {
  Conversation,
  ConversationMessage,
  ConversationSummary,
} from "@maitian/shared";
import {
  ChatCircleIcon,
  PlusIcon,
  TrashIcon,
  ArrowUpIcon,
  StopIcon,
  CopyIcon,
  ArrowClockwiseIcon,
  SparkleIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  WarningCircleIcon,
  SidebarSimpleIcon,
  AtIcon,
  PaperclipIcon,
  XIcon,
  UsersThreeIcon,
  NotePencilIcon,
} from "@phosphor-icons/react";
import { useLocation, useNavigate } from "react-router";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ActionBarPrimitive,
  ThreadPrimitive,
  useLocalRuntime,
  useAui,
  unstable_useMentionAdapter,
  AttachmentPrimitive,
  type AttachmentAdapter,
  type ChatModelAdapter,
  type ThreadMessage,
} from "@assistant-ui/react";
import { usePersona } from "../state/persona";
import {
  Button,
  Empty,
  Modal,
  formatNumber,
  PLATFORM_LABELS,
} from "../components/ui";
import { api, request, PERSONAS_INVALIDATED } from "../api";
import { conversationPath, groupConversations } from "../conversations";
import { IconButton, SearchBox } from "../components/WorkspaceUi";
import { stageLabel } from "../components/LibraryEditor";

function messageText(message: ThreadMessage): string {
  return message.content
    .filter(
      (
        part,
      ): part is Extract<(typeof message.content)[number], { type: "text" }> =>
        part.type === "text",
    )
    .map((part) => part.text)
    .join("\n");
}

function parseSseChunk(chunk: string): { event: string; data: string } | null {
  let event = "message";
  const data: string[] = [];
  for (const line of chunk.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trim());
  }
  return data.length ? { event, data: data.join("\n") } : null;
}

type AgentReference = {
  type: "benchmark" | "library" | "post";
  id: string;
  label: string;
};

function messageImages(message: ThreadMessage): string[] {
  const parts = [
    ...message.content,
    ...(message.role === "user"
      ? message.attachments.flatMap((attachment) => attachment.content)
      : []),
  ];
  return parts.flatMap((part) =>
    part.type === "image" && typeof part.image === "string"
      ? [part.image]
      : [],
  );
}

function storedMessage(message: ConversationMessage) {
  const { images, ...rest } = message;
  const attachments = images?.length
    ? images.map((image, index) => {
        const mime = image.startsWith("data:image/png")
          ? "image/png"
          : image.startsWith("data:image/webp")
            ? "image/webp"
            : "image/jpeg";
        return {
          id: `${message.id}-image-${index}`,
          type: "image" as const,
          name: `附件 ${index + 1}`,
          contentType: mime,
          status: { type: "complete" as const },
          content: [{ type: "image" as const, image }],
        };
      })
    : undefined;
  return {
    ...rest,
    createdAt: new Date(message.createdAt),
    attachments,
  };
}

function compressImage(file: File, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    void createImageBitmap(file)
      .then((bitmap) => {
        const scale = Math.min(
          1,
          1600 / Math.max(bitmap.width, bitmap.height),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法处理图片");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        resolve(canvas.toDataURL("image/jpeg", 0.86));
      })
      .catch(reject)
      .finally(() => signal?.removeEventListener("abort", abort));
  });
}

class CompressedImageAttachmentAdapter implements AttachmentAdapter {
  accept = "image/png,image/jpeg,image/webp";

  constructor(
    private readonly personaId: string,
    private readonly conversationId: string,
  ) {}

  async add({ file }: { file: File }) {
    return {
      id: crypto.randomUUID(),
      type: "image" as const,
      name: file.name,
      contentType: file.type,
      file,
      status: { type: "requires-action" as const, reason: "composer-send" as const },
    };
  }

  async remove() {}

  async send(
    attachment: Parameters<AttachmentAdapter["send"]>[0],
    options?: { signal?: AbortSignal },
  ) {
    const image = await compressImage(attachment.file, options?.signal);
    const response = await fetch(
      `/api/personas/${encodeURIComponent(this.personaId)}/conversations/${encodeURIComponent(this.conversationId)}/attachments`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dataUrl: image,
          name: attachment.name,
        }),
        signal: options?.signal,
      },
    );
    if (!response.ok) {
      let message = `附件上传失败：HTTP ${response.status}`;
      try {
        const detail = (await response.json()) as { message?: string };
        if (detail.message) message = detail.message;
      } catch {
        // Keep the HTTP status message.
      }
      throw new Error(message);
    }
    const stored = (await response.json()) as { url: string };
    return {
      ...attachment,
      status: { type: "complete" as const },
      content: [
        { type: "image" as const, image: stored.url, filename: attachment.name },
      ],
    };
  }
}

const mentionFormatter = {
  serialize(item: { label: string }) {
    return `@${item.label} `;
  },
  parse(text: string) {
    return [{ kind: "text" as const, text }];
  },
};

type ToolStep = {
  name: string;
  phase: "start" | "end" | "reset";
  isError?: boolean;
};
function createAdapter(
  personaId: string,
  onTool: (step: ToolStep) => void,
  options: {
    getReferences: () => AgentReference[];
    contentId?: number;
    onConsumed: () => void;
  },
): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }) {
      onTool({ name: "", phase: "reset" });
      const current = messages.filter(
        (message) =>
          message.role === "user" || message.role === "assistant",
      );
      const lastUser = current.map((message) => message.role).lastIndexOf("user");
      const payload = {
        personaId,
        contentId: options.contentId,
        messages: current.map((message, index) => ({
          role: message.role as "user" | "assistant",
          content: messageText(message),
          images:
            index === lastUser && message.role === "user"
              ? messageImages(message)
              : undefined,
          references:
            index === lastUser && message.role === "user"
              ? options.getReferences()
              : undefined,
        })),
      };
      options.onConsumed();
      const response = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: abortSignal,
      });
      if (!response.ok) {
        let message = `Agent 请求失败：HTTP ${response.status}`;
        try {
          const body = (await response.json()) as { message?: string };
          if (body.message) message = body.message;
          if (response.status === 404 && /persona not found/i.test(message)) {
            window.dispatchEvent(
              new CustomEvent(PERSONAS_INVALIDATED, { detail: { personaId } }),
            );
            message = "正在更新画像，请稍候。";
          }
        } catch {
          // ignore
        }
        throw new Error(message);
      }
      if (!response.body) throw new Error("Agent 没有返回流");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let text = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf("\n\n");
        while (index >= 0) {
          const chunk = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const parsed = parseSseChunk(chunk);
          if (parsed) {
            const data = JSON.parse(parsed.data) as {
              text?: string;
              message?: string;
              name?: string;
              phase?: "start" | "end";
              isError?: boolean;
            };
            if (parsed.event === "text" && data.text) {
              text = data.text;
              yield { content: [{ type: "text" as const, text }] };
            } else if (parsed.event === "error") {
              throw new Error(data.message ?? "Agent 执行失败");
            } else if (parsed.event === "tool" && data.name && data.phase) {
              onTool({
                name: data.name,
                phase: data.phase,
                isError: data.isError,
              });
            } else if (parsed.event === "done" && data.text && !text) {
              text = data.text;
              yield { content: [{ type: "text" as const, text }] };
            }
          }
          index = buffer.indexOf("\n\n");
        }
      }
    },
  };
}

function MarkdownText({ text }: { text: string }) {
  return (
    <div className="agent-markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        disallowedElements={["img"]}
        components={{
          a: ({ node: _node, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer noopener" />
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
function ChatMessage() {
  return (
    <MessagePrimitive.Root className="aui-message">
      <MessagePrimitive.If user>
        <div className="aui-message-bubble aui-user">
          <MessagePrimitive.Parts />
          <MessagePrimitive.Attachments>
            {({ attachment }) =>
              attachment.type === "image" ? (
                <div className="agent-message-attachments">
                  <StoredAttachmentImage attachment={attachment} />
                </div>
              ) : null
            }
          </MessagePrimitive.Attachments>
        </div>
      </MessagePrimitive.If>
      <MessagePrimitive.Error>
        <span role="alert" className="agent-save-error">
          回答未完成，请重新发送。
        </span>
      </MessagePrimitive.Error>
      <MessagePrimitive.If assistant>
        <div className="agent-message-avatar">
          <img src="/brand/maitian.png" alt="麦田 Agent" />
        </div>
        <div className="aui-message-bubble aui-assistant">
          <MessagePrimitive.Parts components={{ Text: MarkdownText }} />
          <ActionBarPrimitive.Root className="agent-message-actions">
            <ActionBarPrimitive.Copy
              className="ui-icon-button"
              aria-label="复制回答"
              title="复制回答"
            >
              <CopyIcon size={15} />
            </ActionBarPrimitive.Copy>
            <ActionBarPrimitive.Reload
              className="ui-icon-button"
              aria-label="重新生成"
              title="重新生成"
            >
              <ArrowClockwiseIcon size={15} />
            </ActionBarPrimitive.Reload>
          </ActionBarPrimitive.Root>
        </div>
      </MessagePrimitive.If>
    </MessagePrimitive.Root>
  );
}

function AttachmentPreview({
  file,
  name,
}: {
  file: File;
  name: string;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const value = URL.createObjectURL(file);
    setUrl(value);
    return () => URL.revokeObjectURL(value);
  }, [file]);
  return url ? <img src={url} alt={name} /> : null;
}

function StoredAttachmentImage({
  attachment,
}: {
  attachment: {
    name: string;
    file?: File;
    content?: ReadonlyArray<{ type: string; image?: string }>;
  };
}) {
  if (attachment.file)
    return (
      <AttachmentPreview file={attachment.file} name={attachment.name} />
    );
  const image = attachment.content?.find(
    (part) => part.type === "image" && typeof part.image === "string",
  )?.image;
  return image ? <img src={image} alt={attachment.name} /> : null;
}

function AgentComposer({
  personaId,
  references,
  onAddReference,
  onRemoveReference,
}: {
  personaId: string;
  references: AgentReference[];
  onAddReference: (reference: AgentReference) => void;
  onRemoveReference: (reference: AgentReference) => void;
}) {
  const [benchmarks, setBenchmarks] = useState<
    Array<{ id: number; name: string; platform: string; followers: number | null; postCount: number }>
  >([]);
  const [library, setLibrary] = useState<
    Array<{ id: number; title: string; status: string; revision: number }>
  >([]);
  useEffect(() => {
    let active = true;
    void Promise.all([api.benchmarks(personaId), api.library(personaId)])
      .then(([accounts, contents]) => {
        if (!active) return;
        setBenchmarks(accounts.items);
        setLibrary(contents.items.filter((item) => item.status !== "archived"));
      })
      .catch(() => {
        // Mentions still work for whatever is already loaded.
      });
    return () => {
      active = false;
    };
  }, [personaId]);
  const aui = useAui();
  const fileInput = useRef<HTMLInputElement>(null);
  const mention = unstable_useMentionAdapter({
    items: [
      ...benchmarks.map((item) => ({
        id: `benchmark:${item.id}`,
        type: "benchmark",
        label: item.name,
        description: `${PLATFORM_LABELS[item.platform] ?? item.platform} · ${formatNumber(item.followers)} 粉丝 · ${item.postCount} 条作品`,
        icon: "benchmark",
      })),
      ...library.map((item) => ({
        id: `library:${item.id}`,
        type: "library",
        label: item.title || `内容 ${item.id}`,
        description: `${stageLabel(item.status)} · r${item.revision}`,
        icon: "library",
      })),
    ],
    iconMap: { benchmark: UsersThreeIcon, library: NotePencilIcon },
    fallbackIcon: NotePencilIcon,
    onInserted: (item) => {
      const [type, ...rest] = item.id.split(":");
      if (type !== "benchmark" && type !== "library") return;
      onAddReference({
        type,
        id: rest.join(":"),
        label: item.label,
      });
    },
  });
  return (
    <ComposerPrimitive.TriggerPopoverRoot>
      <div className="agent-composer-shell">
        <ComposerPrimitive.TriggerPopover
          char="@"
          adapter={mention.adapter}
          className="agent-mention-popover"
        >
          <ComposerPrimitive.TriggerPopover.Directive
            formatter={mentionFormatter}
            onInserted={(item) => {
              const [type, ...rest] = item.id.split(":");
              if (type !== "benchmark" && type !== "library") return;
              onAddReference({
                type,
                id: rest.join(":"),
                label: item.label,
              });
            }}
          />
          <ComposerPrimitive.TriggerPopoverItems>
            {(items) =>
              items.length ? (
                items.map((item, index) => (
                  <ComposerPrimitive.TriggerPopoverItem
                    key={item.id}
                    item={item}
                    index={index}
                    className="agent-mention-item"
                  >
                    {item.type === "benchmark" ? (
                      <UsersThreeIcon size={17} />
                    ) : (
                      <NotePencilIcon size={17} />
                    )}
                    <span>
                      <strong>{item.label}</strong>
                      <small>{item.description}</small>
                    </span>
                  </ComposerPrimitive.TriggerPopoverItem>
                ))
              ) : (
                <div className="agent-mention-empty">
                  <AtIcon size={16} />
                  没有匹配的对标账号或内容库条目
                </div>
              )
            }
          </ComposerPrimitive.TriggerPopoverItems>
        </ComposerPrimitive.TriggerPopover>
        <ComposerPrimitive.Root className="aui-composer">
          {references.length ? (
            <div className="agent-reference-chips">
              {references.map((reference) => (
                <span
                  className="agent-reference-chip"
                  key={reference.type + ":" + reference.id}
                >
                  {reference.type === "benchmark" ? (
                    <UsersThreeIcon size={13} />
                  ) : (
                    <NotePencilIcon size={13} />
                  )}
                  @{reference.label}
                  <button
                    type="button"
                    aria-label={`移除引用：${reference.label}`}
                    onClick={() => onRemoveReference(reference)}
                  >
                    <XIcon size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <ComposerPrimitive.Attachments>
            {({ attachment }) =>
              attachment.type === "image" && attachment.file ? (
                <div className="agent-attachments">
                  <AttachmentPrimitive.Root className="agent-attachment">
                    <AttachmentPreview
                      file={attachment.file}
                      name={attachment.name}
                    />
                    <span>{attachment.name}</span>
                    <AttachmentPrimitive.Remove
                      className="agent-attachment-remove"
                      aria-label={`移除附件：${attachment.name}`}
                    >
                      <XIcon size={12} />
                    </AttachmentPrimitive.Remove>
                  </AttachmentPrimitive.Root>
                </div>
              ) : null
            }
          </ComposerPrimitive.Attachments>
          <ComposerPrimitive.Input
            className="aui-input"
            placeholder="描述你的问题，输入 @ 引用对标账号或内容库，也可以附截图…"
            rows={2}
          />
          <div className="agent-composer-controls">
            <div className="agent-composer-tools">
              <button
                type="button"
                className="ui-icon-button"
                aria-label="添加图片附件"
                title="添加图片附件"
                onClick={() => fileInput.current?.click()}
              >
                <PaperclipIcon size={17} />
              </button>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = "";
                  for (const file of files.slice(0, 6)) {
                    void aui.composer.addAttachment(file);
                  }
                }}
              />
              <span>@ 引用 · 支持图片</span>
            </div>
            <span className="agent-composer-hint">Enter 发送 · Shift + Enter 换行</span>
            <ThreadPrimitive.If running={false}>
              <ComposerPrimitive.Send
                className="aui-send"
                aria-label="发送消息"
                title="发送消息"
              >
                <ArrowUpIcon size={19} weight="bold" />
              </ComposerPrimitive.Send>
            </ThreadPrimitive.If>
            <ThreadPrimitive.If running>
              <ComposerPrimitive.Cancel
                className="aui-send aui-stop"
                aria-label="停止生成"
                title="停止生成"
              >
                <StopIcon size={16} weight="fill" />
              </ComposerPrimitive.Cancel>
            </ThreadPrimitive.If>
          </div>
        </ComposerPrimitive.Root>
      </div>
    </ComposerPrimitive.TriggerPopoverRoot>
  );
}

function ChatRuntime({
  personaId,
  conversation,
  contentId,
  onSaved,
  flush,
  initialPrompt,
}: {
  personaId: string;
  conversation: Conversation;
  contentId?: number;
  onSaved: (value: ConversationSummary) => void;
  flush: RefObject<() => Promise<void>>;
  initialPrompt?: string;
}) {
  const [tools, setTools] = useState<ToolStep[]>([]);
  const [references, setReferences] = useState<AgentReference[]>([]);
  const referencesRef = useRef<AgentReference[]>([]);
  const revisionRef = useRef(conversation.revision);
  referencesRef.current = references;
  const onTool = useCallback(
    (step: ToolStep) =>
      setTools((prev) =>
        step.phase === "reset"
          ? []
          : [...prev.filter((item) => item.name !== step.name), step],
      ),
    [],
  );
  const adapter = useMemo(
    () =>
      createAdapter(personaId, onTool, {
        getReferences: () => referencesRef.current,
        contentId,
        onConsumed: () => setReferences([]),
      }),
    [personaId, onTool, contentId],
  );
  const runtime = useLocalRuntime(adapter, {
    maxSteps: 4,
    adapters: {
      attachments: new CompressedImageAttachmentAdapter(
        personaId,
        conversation.id,
      ),
    },
    initialMessages: conversation.messages.map(storedMessage),
  });
  useEffect(() => {
    if (initialPrompt) runtime.thread.composer.setText(initialPrompt);
  }, [initialPrompt, runtime]);
  const [saveError, setSaveError] = useState("");
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    let signature = JSON.stringify(conversation.messages);
    let lastUser = conversation.messages
      .filter((message) => message.role === "user")
      .at(-1)?.id;
    let queue = Promise.resolve();
    let active = true;
    let failure: Error | null = null;
    const save = (force = false) => {
      const state = runtime.thread.getState();
      const messages: ConversationMessage[] = state.messages
        .filter(
          (message) => message.role === "user" || message.role === "assistant",
        )
        .map((message) => ({
          id: message.id,
          role: message.role as "user" | "assistant",
          content: messageText(message),
          images:
            message.role === "user" ? messageImages(message) : undefined,
          createdAt: message.createdAt.toISOString(),
        }))
        .filter((message) => message.content.length > 0);
      const user = messages
        .filter((message) => message.role === "user")
        .at(-1)?.id;
      if (!force && state.isRunning && user === lastUser) return;
      const next = JSON.stringify(messages);
      if (!messages.length || next === signature) return;
      signature = next;
      lastUser = user;
      queue = queue
        .then(async () => {
          const saved = await request<Conversation>(
            conversationPath(personaId, conversation.id),
            {
              method: "PATCH",
              body: JSON.stringify({ revision: revisionRef.current, messages }),
            },
          );
          revisionRef.current = saved.revision;
          failure = null;
          onSaved(saved);
          if (active) setSaveError("");
        })
        .catch((error: unknown) => {
          failure = error instanceof Error ? error : new Error(String(error));
          if (signature === next) signature = "";
          if (active)
            setSaveError(
              error instanceof Error ? error.message : String(error),
            );
        });
    };
    saveRef.current = () => save(true);
    const flushCurrent = async () => {
      save(true);
      await queue;
      if (failure) throw failure;
    };
    flush.current = flushCurrent;
    const unsubscribe = runtime.thread.subscribe(() => save());
    return () => {
      unsubscribe();
      active = false;
      runtime.thread.cancelRun();
      save(true);
      if (flush.current === flushCurrent)
        flush.current = async () => {
          await queue;
          if (failure) throw failure;
        };
    };
  }, [runtime, conversation, personaId, onSaved, flush]);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="aui-thread">
        <ThreadPrimitive.Viewport className="aui-viewport">
          <ThreadPrimitive.Empty>
            <div className="aui-empty">
              <div className="agent-welcome-mark">
                <img src="/brand/maitian.png" alt="" />
              </div>
              <h2>今天准备创作什么？</h2>
              <p>查对标、找内容，或继续整理一条草稿。</p>
              <div className="suggestion-grid">
                {[
                  "这个画像现在有哪些对标账号？各自的体量如何？",
                  "最近采集的内容里，哪些是低粉爆款？为什么？",
                  "帮我设计这个画像接下来 5 个选题方向",
                  "解释一下为什么最近这条内容数据好/差",
                ].map((suggestion) => (
                  <button
                    className="suggestion"
                    key={suggestion}
                    onClick={() =>
                      runtime.thread.append({
                        role: "user",
                        content: [{ type: "text", text: suggestion }],
                      })
                    }
                  >
                    <SparkleIcon size={16} />
                    <span>{suggestion}</span>
                  </button>
                ))}
              </div>
            </div>
          </ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages>
            {() => <ChatMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Viewport>
        {tools.length ? (
          <details
            className="agent-tool-activity"
            open={tools.some((tool) => tool.phase === "start")}
          >
            <summary>
              {tools.some((tool) => tool.phase === "start") ? (
                <CircleNotchIcon className="is-spinning" size={14} />
              ) : (
                <CheckCircleIcon size={14} />
              )}
              已处理 {tools.length} 项数据任务
            </summary>
            {tools.map((tool) => (
              <div key={tool.name}>
                {tool.phase === "start" ? (
                  <CircleNotchIcon className="is-spinning" size={13} />
                ) : tool.isError ? (
                  <WarningCircleIcon size={13} />
                ) : (
                  <CheckCircleIcon size={13} />
                )}
                {{
                  persona_context: "读取画像",
                  persona_list: "读取画像列表",
                  account_list: "读取自有账号",
                  benchmark_list: "查询对标账号",
                  benchmark_sync: "同步账号",
                  benchmark_add: "添加对标",
                  posts_list: "检索内容",
                  content_get: "读取内容详情",
                  content_import: "从链接导入",
                  content_analysis: "读取转写拆解",
                  content_transcribe: "发起转写拆解",
                  recommendations_list: "读取每日推荐",
                  discover_run: "采集与推荐",
                  library_save: "加入内容库",
                  library_list: "读取内容库",
                  library_get: "读取稿件",
                  library_create: "新建内容",
                  library_update: "更新稿件",
                  folder_list: "读取文件夹",
                  folder_create: "新建文件夹",
                  folder_delete: "删除文件夹",
                  job_list: "读取任务列表",
                  job_get: "读取任务",
                  job_cancel: "取消任务",
                  job_retry: "重试任务",
                  job_discover: "排队采集",
                  job_import: "排队导入",
                  insights_search: "检索历史洞察",
                  insight_write: "保存洞察",
                  archive_calls: "读取调用记录",
                  archive_media: "查询素材",
                  spend_today: "读取花费",
                }[tool.name] || tool.name}
                <span>
                  {tool.phase === "start"
                    ? "执行中"
                    : tool.isError
                      ? "未完成"
                      : "已完成"}
                </span>
              </div>
            ))}
          </details>
        ) : null}
        {saveError ? (
          <div className="agent-save-error" role="alert">
            对话尚未保存：{saveError}{" "}
            <Button size="sm" onClick={() => saveRef.current()}>
              重试保存
            </Button>
          </div>
        ) : null}
        <AgentComposer
          personaId={personaId}
          references={references}
          onAddReference={(reference) =>
            setReferences((prev) =>
              prev.some(
                (item) =>
                  item.type === reference.type && item.id === reference.id,
              )
                ? prev
                : [...prev, reference],
            )
          }
          onRemoveReference={(reference) =>
            setReferences((prev) =>
              prev.filter(
                (item) =>
                  !(
                    item.type === reference.type && item.id === reference.id
                  ),
              ),
            )
          }
        />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function AgentWorkspace({
  personaId,
  contentId,
  conversationId,
}: {
  personaId: string;
  contentId?: number;
  conversationId?: string;
}) {
  const navigate = useNavigate();
  const [historyCollapsed, setHistoryCollapsed] = useState(
    () => window.matchMedia("(max-width: 760px)").matches,
  );
  const [historyQuery, setHistoryQuery] = useState("");
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState<{ id: string; text: string } | null>(
    null,
  );
  const loadId = useRef(0);
  const flush = useRef<() => Promise<void>>(async () => {});
  const removedIds = useRef(new Set<string>());
  const saved = useCallback(
    (value: ConversationSummary) =>
      setItems((prev) =>
        removedIds.current.has(value.id)
          ? prev
          : [...prev.filter((item) => item.id !== value.id), value].sort(
              (a, b) => b.updatedAt.localeCompare(a.updatedAt),
            ),
      ),
    [],
  );
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      await flush.current();
      const value = await request<Conversation>(conversationPath(personaId), {
        method: "POST",
      });
      saved(value);
      setSelected(value.id);
      navigate("/agent?conversation=" + value.id, { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const open = async (id: string) => {
    if (id === selected) return;
    setBusy(true);
    try {
      await flush.current();
      setSelected(id);
      if (window.matchMedia("(max-width: 760px)").matches)
        setHistoryCollapsed(true);
      navigate("/agent?conversation=" + id, { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const controller = new AbortController();
    void request<{ items: ConversationSummary[] }>(
      conversationPath(personaId),
      { signal: controller.signal },
    )
      .then(async (result) => {
        if (controller.signal.aborted) return;
        if (contentId) {
          const content = await api.libraryItem(personaId, contentId);
          if (controller.signal.aborted) return;
          const value = conversationId
            ? await request<Conversation>(
                conversationPath(personaId, conversationId),
                { signal: controller.signal },
              )
            : await request<Conversation>(conversationPath(personaId), {
                method: "POST",
                signal: controller.signal,
              });
          if (controller.signal.aborted) return;
          setItems([
            value,
            ...result.items.filter((item) => item.id !== value.id),
          ]);
          setSelected(value.id);
          if (!value.messages.length)
            setPrompt({
              id: value.id,
              text: `请帮我继续完善这条内容，结合当前画像给出可执行的脚本或文案草稿。\n\n标题：${content.title}\n创作角度：${content.angle || "待补充"}\n我的稿件：\n${content.body || "还没有正文"}\n来源素材与备注：\n${content.notes || "暂无"}`,
            });
          if (!conversationId)
            navigate(
              "/agent?conversation=" + value.id + "&content=" + contentId,
              { replace: true },
            );
        } else {
          setItems(result.items);
          setSelected(
            result.items.find((item) => item.id === conversationId)?.id ??
              result.items[0]?.id ??
              null,
          );
        }
        setError("");
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [personaId, contentId, conversationId, navigate]);
  useEffect(() => {
    const id = ++loadId.current;
    setConversation(null);
    if (!selected) return;
    const controller = new AbortController();
    void request<Conversation>(conversationPath(personaId, selected), {
      signal: controller.signal,
    })
      .then((value) => {
        if (id === loadId.current) {
          setConversation(value);
          setError("");
        }
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted && id === loadId.current)
          setError(reason.message);
      });
    return () => controller.abort();
  }, [personaId, selected]);
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    removedIds.current.add(deleting.id);
    try {
      await request(conversationPath(personaId, deleting.id), {
        method: "DELETE",
      });
      const remaining = items.filter((item) => item.id !== deleting.id);
      setItems(remaining);
      if (selected === deleting.id) setSelected(remaining[0]?.id ?? null);
      if (selected === deleting.id)
        navigate(
          remaining[0] ? "/agent?conversation=" + remaining[0].id : "/agent",
          { replace: true },
        );
      setDeleting(null);
      setError("");
    } catch (reason) {
      removedIds.current.delete(deleting.id);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className={`agent-layout ${historyCollapsed ? "history-collapsed" : ""}`}
    >
      <aside
        className="agent-history"
        aria-label="历史对话"
        aria-hidden={historyCollapsed || undefined}
        inert={historyCollapsed || undefined}
      >
        <Button
          className="agent-new"
          onClick={() => void create()}
          disabled={busy}
        >
          <PlusIcon size={17} />
          新建对话
        </Button>
        <SearchBox
          value={historyQuery}
          onChange={setHistoryQuery}
          placeholder="搜索历史对话"
        />
        <div className="agent-history-list">
          {loading ? <Empty>加载中…</Empty> : null}
          {!loading && items.length === 0 ? (
            <Empty>还没有历史对话</Empty>
          ) : null}
          {groupConversations(
            items.filter((item) =>
              item.title.toLowerCase().includes(historyQuery.toLowerCase()),
            ),
          ).map((group) => (
            <section className="agent-history-group" key={group.label}>
              <h2>{group.label}</h2>
              {group.items.map((item) => (
                <div
                  className={`agent-history-row ${item.id === selected ? "on" : ""}`}
                  key={item.id}
                >
                  <button
                    className="agent-conversation"
                    disabled={busy}
                    onClick={() => void open(item.id)}
                    aria-current={item.id === selected ? "true" : undefined}
                  >
                    <ChatCircleIcon size={16} />
                    <span>{item.title}</span>
                  </button>
                  <button
                    className="agent-delete"
                    aria-label={`删除对话：${item.title}`}
                    onClick={() => setDeleting(item)}
                  >
                    <TrashIcon size={15} />
                  </button>
                </div>
              ))}
            </section>
          ))}
        </div>
      </aside>
      <div className="agent-chat">
        <header className="agent-chat-header">
          <IconButton
            label={historyCollapsed ? "展开历史对话" : "收起历史对话"}
            onClick={() => setHistoryCollapsed((value) => !value)}
          >
            <SidebarSimpleIcon size={19} />
          </IconButton>
          <span>{conversation?.title || "开始对话"}</span>
          <small>自动保存</small>
        </header>
        {error ? (
          <div className="error-box" role="alert">
            {error}
          </div>
        ) : null}
        {conversation ? (
          <ChatRuntime
            key={conversation.id}
            personaId={personaId}
            conversation={conversation}
            contentId={contentId}
            onSaved={saved}
            flush={flush}
            initialPrompt={
              prompt?.id === conversation.id ? prompt.text : undefined
            }
          />
        ) : (
          <div className="agent-start">
            <ChatCircleIcon size={36} />
            <p>{selected ? "加载对话…" : "开始一段新对话"}</p>
            {!selected ? (
              <Button
                variant="primary"
                onClick={() => void create()}
                disabled={busy}
              >
                新建对话
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {deleting ? (
        <Modal
          title="删除对话"
          subtitle={deleting.title}
          onClose={() => {
            if (!busy) setDeleting(null);
          }}
        >
          <p>从历史列表中移除这段对话。</p>
          <div className="modal-actions">
            <Button disabled={busy} onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              删除对话
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function AgentPage() {
  const { current, loading } = usePersona();
  const location = useLocation();
  const contentId =
    Number(new URLSearchParams(location.search).get("content")) || undefined;
  const conversationId =
    new URLSearchParams(location.search).get("conversation") || undefined;
  return current ? (
    <AgentWorkspace
      key={current.id}
      personaId={current.id}
      contentId={contentId}
      conversationId={conversationId}
    />
  ) : (
    <Empty>{loading ? "正在加载画像…" : "先创建画像。"}</Empty>
  );
}
