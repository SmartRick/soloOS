import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AgentCard,
  AgentChoiceCard,
  AgentMessagePart,
  AgentReference,
  AgentRunSnapshot,
  Conversation,
  ConversationMessage,
  ConversationSummary,
} from "@maitian/shared";
import {
  ArrowClockwiseIcon,
  ArrowUpIcon,
  AtIcon,
  BrainIcon,
  CaretRightIcon,
  ChatCircleIcon,
  CheckCircleIcon,
  CheckIcon,
  CheckSquareIcon,
  CircleNotchIcon,
  CopyIcon,
  FileIcon,
  PaperclipIcon,
  PencilSimpleIcon,
  PlusIcon,
  SidebarSimpleIcon,
  SparkleIcon,
  StopIcon,
  TrashIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useLocation, useNavigate } from "react-router";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { api, PERSONAS_INVALIDATED, request } from "../api";
import {
  AgentCardsStack,
  ChoiceCardGroupView,
  type AgentCardActions,
} from "../components/AgentCards";
import {
  AgentPromptEditor,
  UserMessageWithRefs,
  type AgentPromptEditorHandle,
  type PromptPayload,
} from "../components/AgentPromptEditor";
import { Button, Empty, Modal } from "../components/ui";
import { IconButton, SearchBox } from "../components/WorkspaceUi";
import { conversationPath, groupConversations } from "../conversations";
import { usePersona } from "../state/persona";

const TOOL_LABELS: Record<string, string> = {
  persona_context: "读取画像上下文",
  persona_list: "读取画像列表",
  persona_create: "新建创作画像",
  persona_update: "更新创作画像",
  account_list: "读取自有账号",
  account_add: "关联自有账号",
  account_update: "更新自有账号",
  benchmark_list: "查询对标账号",
  benchmark_sync: "同步对标账号",
  benchmark_add: "添加对标账号",
  benchmark_update: "更新对标账号",
  posts_list: "检索对标内容",
  content_get: "读取内容详情",
  content_import: "从链接导入",
  content_analysis: "读取转写拆解",
  content_transcribe: "发起转写拆解",
  recommendations_list: "读取每日推荐",
  discover_run: "采集与推荐",
  library_save: "加入内容库",
  library_list: "读取内容库",
  library_search: "全文检索内容库",
  library_get: "读取稿件详情",
  library_create: "新建内容库稿件",
  library_propose: "提交改稿建议",
  library_update: "更新内容库稿件",
  library_archive: "归档内容库条目",
  folder_list: "读取文件夹",
  folder_create: "新建文件夹",
  folder_delete: "删除文件夹",
  job_list: "读取任务列表",
  job_get: "读取任务详情",
  job_cancel: "取消任务",
  job_retry: "重试任务",
  job_discover: "排队采集",
  job_import: "排队导入",
  insights_search: "检索历史洞察",
  insight_write: "保存创作洞察",
  insight_update: "更新创作洞察",
  insight_delete: "删除创作洞察",
  archive_calls: "读取调用记录",
  archive_media: "查询媒体存档",
  spend_today: "读取今日花费",
  publish_overview: "读取发布总览",
  publish_episodes: "读取发布期数",
  publish_episode_get: "读取发布详情",
  publish_account_works: "读取历史账号作品",
  publish_followers: "查询粉丝趋势",
  own_baseline_summary: "计算自有作品基线",
  calendar_list: "查看发布日历",
  schedule_create: "新建发布排期",
  schedule_update: "调整发布排期",
  schedule_config_get: "读取定时配置",
  persona_schedule_update: "更新定时配置",
  ui_ask_choices: "生成交互选择卡",
  ui_present_cards: "生成内容卡片",
  ui_present_link_analysis: "生成链接拆解卡",
};

const WELCOME_SUGGESTIONS = [
  {
    label: "对话式新建 / 完善创作画像",
    text: "我想通过对话新建一个创作画像，请分步用选项卡片问我几个关键问题，最后给我摘要确认后再创建。",
  },
  {
    label: "查查我内容库里之前记过什么",
    text: "帮我检索内容库，列出我最近记录的笔记与核心想法卡片。",
  },
  {
    label: "基于我的画像推荐对标账号",
    text: "基于当前画像的定位和目标粉丝区间，给我推荐最值得学习的对标账号，并用卡片展示推荐理由。",
  },
  {
    label: "查看本月发布日历并安排排期",
    text: "帮我查看本月的发布日历排期与空档期，给出下一次更新的排期建议。",
  },
  {
    label: "复盘我历史作品的表现基线",
    text: "读取我已同步的历史账号作品基线和 Top 作品，总结哪些选题表现最好、接下来该怎么拍。",
  },
  {
    label: "拆解一条爆款视频链接",
    text: "请先告诉我怎么发链接给你，接下来我会贴一条视频/图文链接让你分析文案结构、为什么火以及对比我方历史作品。",
  },
];

interface PendingAttachment {
  id: string;
  file: File;
  kind: "image" | "file";
  previewUrl?: string;
}

function parseSseChunk(chunk: string): { event: string; data: string } | null {
  let event = "message";
  const data: string[] = [];
  for (const line of chunk.split(/\r?\n/)) {
    if (line.startsWith(":")) continue;
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trim());
  }
  return data.length ? { event, data: data.join("\n") } : null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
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
      .catch(reject);
  });
}

async function uploadImageAttachment(
  personaId: string,
  conversationId: string,
  file: File,
): Promise<string> {
  const dataUrl = await compressImage(file);
  const response = await fetch(
    `/api/personas/${encodeURIComponent(personaId)}/conversations/${encodeURIComponent(conversationId)}/attachments`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dataUrl, name: file.name }),
    },
  );
  if (!response.ok) {
    let message = `附件上传失败：HTTP ${response.status}`;
    try {
      const detail = (await response.json()) as { message?: string };
      if (detail.message) message = detail.message;
    } catch {
      // keep status text
    }
    throw new Error(message);
  }
  const stored = (await response.json()) as { url: string };
  return stored.url;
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

function ThinkingBlock({
  text,
  done,
}: {
  text: string;
  done?: boolean;
}) {
  const isStreaming = !done;
  const [open, setOpen] = useState(isStreaming);
  useEffect(() => {
    if (isStreaming) setOpen(true);
    else setOpen(false);
  }, [isStreaming]);

  const charCount = text.trim().length;
  return (
    <details
      className={`agent-thinking${isStreaming ? " is-streaming" : ""}`}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="agent-thinking-summary">
        {isStreaming ? (
          <CircleNotchIcon size={14} className="is-spinning" />
        ) : (
          <BrainIcon size={14} weight="duotone" />
        )}
        <span>
          {isStreaming ? "正在深度思考…" : `思考过程（${charCount} 字）`}
        </span>
        <CaretRightIcon size={12} className="agent-thinking-caret" />
      </summary>
      {text ? <div className="agent-thinking-body">{text}</div> : null}
    </details>
  );
}

type ToolPart = Extract<AgentMessagePart, { type: "tool" }>;

function ToolChainBlock({ steps }: { steps: ToolPart[] }) {
  return (
    <div className="agent-tool-chain" role="region" aria-label="工具调用链路">
      {steps.map((step, index) => {
        const label = TOOL_LABELS[step.name] || step.name;
        const isStart = step.phase === "start";
        return (
          <div
            key={`${step.callId}-${index}`}
            className={`agent-tool-node${isStart ? " is-running" : step.isError ? " is-error" : " is-done"}`}
          >
            <span className="agent-tool-node-dot" aria-hidden="true">
              {isStart ? (
                <CircleNotchIcon size={13} className="is-spinning" />
              ) : step.isError ? (
                <WarningCircleIcon size={13} weight="fill" />
              ) : (
                <CheckCircleIcon size={13} weight="fill" />
              )}
            </span>
            <span className="agent-tool-node-label">{label}</span>
            {step.argsSummary ? (
              <span className="agent-tool-node-args" title={step.argsSummary}>
                {step.argsSummary}
              </span>
            ) : null}
            <span className="agent-tool-node-state">
              {isStart ? "执行中" : step.isError ? "异常" : "完成"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

type GroupedBlock =
  | { kind: "thinking"; text: string; done?: boolean }
  | { kind: "tools"; steps: ToolPart[] }
  | { kind: "text"; text: string }
  | { kind: "card"; card: AgentCard };

function groupMessageParts(parts: AgentMessagePart[]): GroupedBlock[] {
  const blocks: GroupedBlock[] = [];
  for (const part of parts) {
    if (part.type === "tool") {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "tools") {
        prev.steps.push(part);
      } else {
        blocks.push({ kind: "tools", steps: [part] });
      }
    } else if (part.type === "thinking") {
      blocks.push({ kind: "thinking", text: part.text, done: part.done });
    } else if (part.type === "text") {
      if (!part.text) continue;
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "text") {
        prev.text += part.text;
      } else {
        blocks.push({ kind: "text", text: part.text });
      }
    } else if (part.type === "card") {
      blocks.push({ kind: "card", card: part.card });
    }
  }
  return blocks;
}

function AssistantMessageView({
  message,
  isLastAssistant,
  isRunning,
  errorText,
  actions,
  onRegenerate,
}: {
  message: ConversationMessage;
  isLastAssistant: boolean;
  isRunning: boolean;
  errorText?: string;
  actions: AgentCardActions;
  onRegenerate: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const parts = message.parts ?? [];
  const hasParts = parts.length > 0;
  // Lift all choice cards from the entire assistant turn so multiple ui_ask_choices calls
  // always merge into ONE unified multi-question card with a single bottom submit button.
  const { nonChoiceParts, turnChoiceCards, extraNonChoiceCards } = useMemo(() => {
    const seenChoiceIds = new Set<string>();
    const choices: AgentChoiceCard[] = [];
    const seenNonChoiceIds = new Set<string>();
    const keptParts: AgentMessagePart[] = [];

    for (const part of parts) {
      if (part.type === "card") {
        if (part.card.type === "choice") {
          if (!seenChoiceIds.has(part.card.id)) {
            seenChoiceIds.add(part.card.id);
            choices.push(part.card);
          }
          continue;
        }
        seenNonChoiceIds.add(part.card.id);
      }
      keptParts.push(part);
    }

    const extraNonChoices: AgentCard[] = [];
    for (const card of message.cards ?? []) {
      if (card.type === "choice") {
        if (!seenChoiceIds.has(card.id)) {
          seenChoiceIds.add(card.id);
          choices.push(card);
        }
      } else if (!seenNonChoiceIds.has(card.id)) {
        seenNonChoiceIds.add(card.id);
        extraNonChoices.push(card);
      }
    }

    return {
      nonChoiceParts: keptParts,
      turnChoiceCards: choices,
      extraNonChoiceCards: extraNonChoices,
    };
  }, [parts, message.cards]);

  const blocks = useMemo(
    () => (hasParts ? groupMessageParts(nonChoiceParts) : []),
    [hasParts, nonChoiceParts],
  );
  const isThisRunning = message.status === "running" || (isLastAssistant && isRunning);

  const copyText = () => {
    const content = message.content.trim();
    if (!content) return;
    void navigator.clipboard.writeText(content).then(() => {
      setCopied(true);
      toast.success("已复制回答内容");
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="aui-message">
      <div className="agent-message-avatar">
        <img src="/brand/maitian.png" alt="麦田 Agent" />
      </div>
      <div className="aui-message-bubble aui-assistant agent-assistant-stream">
        {hasParts ? (
          <div className="agent-timeline">
            {blocks.map((block, index) => {
              if (block.kind === "thinking") {
                return (
                  <ThinkingBlock
                    key={`th-${index}`}
                    text={block.text}
                    done={block.done ?? !isThisRunning}
                  />
                );
              }
              if (block.kind === "tools") {
                return <ToolChainBlock key={`tl-${index}`} steps={block.steps} />;
              }
              if (block.kind === "card") {
                return (
                  <AgentCardsStack
                    key={`cd-${block.card.id}`}
                    cards={[block.card]}
                    actions={actions}
                  />
                );
              }
              return <MarkdownText key={`tx-${index}`} text={block.text} />;
            })}
          </div>
        ) : message.content ? (
          <MarkdownText text={message.content} />
        ) : null}

        {extraNonChoiceCards.length ? (
          <AgentCardsStack cards={extraNonChoiceCards} actions={actions} />
        ) : null}

        {turnChoiceCards.length ? (
          <div className="ac-stack">
            <ChoiceCardGroupView cards={turnChoiceCards} actions={actions} />
          </div>
        ) : null}

        {isThisRunning && !blocks.length && !turnChoiceCards.length && !message.content ? (
          <div className="agent-waiting-pill">
            <CircleNotchIcon size={14} className="is-spinning" />
            <span>正在理解问题并准备响应…</span>
          </div>
        ) : null}

        {message.status === "cancelled" ? (
          <div className="agent-status-note">已停止生成（已保留当前内容）</div>
        ) : null}

        {message.status === "error" || (isLastAssistant && errorText) ? (
          <div className="agent-status-note is-err" role="alert">
            <WarningCircleIcon size={14} weight="fill" />
            <span>{errorText || "回答未完成，请点击重新生成。"}</span>
          </div>
        ) : null}

        {!isThisRunning ? (
          <div className="agent-message-actions">
            {message.content.trim() ? (
              <button
                type="button"
                className="ui-icon-button"
                aria-label="复制回答"
                title="复制回答"
                onClick={copyText}
              >
                {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
              </button>
            ) : null}
            {isLastAssistant ? (
              <button
                type="button"
                className="ui-icon-button"
                aria-label="重新生成"
                title="重新生成"
                onClick={onRegenerate}
              >
                <ArrowClockwiseIcon size={15} />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function mergeRunSnapshotIntoMessages(
  messages: ConversationMessage[],
  run: AgentRunSnapshot,
): ConversationMessage[] {
  const exists = messages.some((msg) => msg.id === run.assistantMessageId);
  const patched: ConversationMessage = {
    id: run.assistantMessageId,
    role: "assistant",
    content: run.text,
    parts: run.parts,
    ...(run.cards.length ? { cards: run.cards } : {}),
    status: run.status,
    createdAt: run.startedAt,
  };
  if (exists) {
    return messages.map((msg) =>
      msg.id === run.assistantMessageId ? { ...msg, ...patched } : msg,
    );
  }
  return [...messages, patched];
}

function ChatThread({
  personaId,
  conversation,
  contentId,
  initialPrompt,
  autoSendPrompt,
  onConversationUpdated,
  onRunningChange,
}: {
  personaId: string;
  conversation: Conversation;
  contentId?: number;
  initialPrompt?: string;
  autoSendPrompt?: string;
  onConversationUpdated: (summary: ConversationSummary) => void;
  onRunningChange: (conversationId: string, running: boolean) => void;
}) {
  const { select: selectPersona, reload: reloadPersonas } = usePersona();
  const [messages, setMessages] = useState<ConversationMessage[]>(
    conversation.messages,
  );
  const [isRunning, setIsRunning] = useState(
    conversation.messages.some(
      (msg) => msg.role === "assistant" && msg.status === "running",
    ),
  );
  const [runError, setRunError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [hasContent, setHasContent] = useState(false);
  const [refCount, setRefCount] = useState(0);

  const editorRef = useRef<AgentPromptEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const streamAbortRef = useRef<AbortController | null>(null);
  const autoSentRef = useRef(false);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  // Cleanup preview object URLs on unmount only
  useEffect(() => {
    return () => {
      for (const att of attachmentsRef.current) {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      }
    };
  }, []);

  const scrollToBottom = useCallback((force = false) => {
    const el = viewportRef.current;
    if (!el) return;
    if (force || stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  useEffect(() => {
    scrollToBottom(false);
  }, [messages, scrollToBottom]);

  const refreshSummary = useCallback(async () => {
    try {
      const latest = await request<Conversation>(
        conversationPath(personaId, conversation.id),
      );
      setMessages(latest.messages);
      onConversationUpdated(latest);
    } catch {
      // Ignore transient refresh failure
    }
  }, [personaId, conversation.id, onConversationUpdated]);

  const attachToStream = useCallback(
    (initialSnap?: AgentRunSnapshot) => {
      streamAbortRef.current?.abort();
      const controller = new AbortController();
      streamAbortRef.current = controller;

      if (initialSnap) {
        setMessages((prev) => mergeRunSnapshotIntoMessages(prev, initialSnap));
        const running = initialSnap.status === "running";
        setIsRunning(running);
        onRunningChange(conversation.id, running);
        if (!running) {
          if (initialSnap.error) setRunError(initialSnap.error);
          return;
        }
      } else {
        setIsRunning(true);
        onRunningChange(conversation.id, true);
      }

      void (async () => {
        try {
          const url = `/api/personas/${encodeURIComponent(personaId)}/conversations/${encodeURIComponent(conversation.id)}/runs/stream`;
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok || !response.body) {
            throw new Error(`连接实时状态失败：HTTP ${response.status}`);
          }
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let idx = buffer.indexOf("\n\n");
            while (idx >= 0) {
              const rawChunk = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              const parsed = parseSseChunk(rawChunk);
              if (parsed) {
                const payload = JSON.parse(parsed.data) as {
                  run?: AgentRunSnapshot;
                  event?: string;
                  personaId?: string;
                  message?: string;
                };
                if (parsed.event === "snapshot" && payload.run) {
                  setMessages((prev) =>
                    mergeRunSnapshotIntoMessages(prev, payload.run!),
                  );
                } else if (parsed.event === "meta" && payload.event) {
                  if (payload.event === "personas_changed") {
                    window.dispatchEvent(
                      new CustomEvent(PERSONAS_INVALIDATED, {
                        detail: { personaId: payload.personaId ?? personaId },
                      }),
                    );
                  }
                } else if (
                  (parsed.event === "done" ||
                    parsed.event === "cancelled" ||
                    parsed.event === "error") &&
                  payload.run
                ) {
                  setMessages((prev) =>
                    mergeRunSnapshotIntoMessages(prev, payload.run!),
                  );
                  setIsRunning(false);
                  onRunningChange(conversation.id, false);
                  if (parsed.event === "error") {
                    const errMsg =
                      payload.message || payload.run.error || "Agent 执行失败";
                    setRunError(errMsg);
                    toast.error(errMsg);
                  }
                  void refreshSummary();
                } else if (parsed.event === "idle") {
                  setIsRunning(false);
                  onRunningChange(conversation.id, false);
                  void refreshSummary();
                }
              }
              idx = buffer.indexOf("\n\n");
            }
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          // 断网重连：拉取后端最新状态确认是否仍在运行
          try {
            const active = await api.activeConversationRun(
              personaId,
              conversation.id,
            );
            if (active.run && active.run.status === "running") {
              attachToStream(active.run);
              return;
            }
            if (active.run) {
              setMessages((prev) =>
                mergeRunSnapshotIntoMessages(prev, active.run!),
              );
            }
          } catch {
            // ignore
          }
          setIsRunning(false);
          onRunningChange(conversation.id, false);
          if (err instanceof Error && err.message) {
            setRunError(err.message);
          }
        }
      })();
    },
    [personaId, conversation.id, onRunningChange, refreshSummary],
  );

  // 挂载/刷新/切回会话时，自动向后端询问是否有运行中（或刚完成）的任务并续接流！
  useEffect(() => {
    let active = true;
    void api
      .activeConversationRun(personaId, conversation.id)
      .then((res) => {
        if (!active) return;
        if (res.run) {
          attachToStream(res.run);
        } else {
          setIsRunning(false);
          onRunningChange(conversation.id, false);
        }
      })
      .catch(() => {
        if (active) setIsRunning(false);
      });
    return () => {
      active = false;
      // 仅断开前端 SSE 订阅，绝不取消后端正在跑的任务！
      streamAbortRef.current?.abort();
    };
  }, [personaId, conversation.id, attachToStream, onRunningChange]);

  useEffect(() => {
    if (initialPrompt) {
      editorRef.current?.setPlainText(initialPrompt);
      setHasContent(Boolean(initialPrompt.trim()));
    }
  }, [initialPrompt]);

  const sendMessage = useCallback(
    async (
      rawText: string,
      references: AgentReference[] = [],
      filesToUpload: PendingAttachment[] = [],
    ) => {
      const text = rawText.trim();
      if (!text || isRunning || submitting) return;
      setSubmitting(true);
      setRunError("");
      stickToBottomRef.current = true;
      try {
        const uploadedImages: string[] = [];
        for (const att of filesToUpload) {
          if (att.kind === "image") {
            uploadedImages.push(
              await uploadImageAttachment(personaId, conversation.id, att.file),
            );
          }
        }
        const started = await api.startConversationRun(
          personaId,
          conversation.id,
          {
            content: text,
            images: uploadedImages.length ? uploadedImages : undefined,
            references: references.length ? references : undefined,
            contentId,
          },
        );
        setMessages(started.conversation.messages);
        onConversationUpdated(started.conversation);
        scrollToBottom(true);
        attachToStream(started.run);
      } catch (reason) {
        const msg = reason instanceof Error ? reason.message : String(reason);
        setRunError(msg);
        toast.error(msg);
      } finally {
        setSubmitting(false);
      }
    },
    [
      personaId,
      conversation.id,
      contentId,
      isRunning,
      submitting,
      onConversationUpdated,
      scrollToBottom,
      attachToStream,
    ],
  );

  const regenerateLast = useCallback(async () => {
    if (isRunning || submitting) return;
    setSubmitting(true);
    setRunError("");
    stickToBottomRef.current = true;
    try {
      const started = await api.startConversationRun(
        personaId,
        conversation.id,
        { regenerate: true, contentId },
      );
      setMessages(started.conversation.messages);
      onConversationUpdated(started.conversation);
      scrollToBottom(true);
      attachToStream(started.run);
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : String(reason);
      setRunError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }, [
    personaId,
    conversation.id,
    contentId,
    isRunning,
    submitting,
    onConversationUpdated,
    scrollToBottom,
    attachToStream,
  ]);

  const stopRun = useCallback(async () => {
    try {
      await api.cancelConversationRun(personaId, conversation.id);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "停止失败");
    }
  }, [personaId, conversation.id]);

  // 自动发起模式（如 AI 对话建/改画像入口）
  useEffect(() => {
    if (
      autoSendPrompt &&
      !autoSentRef.current &&
      conversation.messages.length === 0
    ) {
      autoSentRef.current = true;
      void sendMessage(autoSendPrompt);
    }
  }, [autoSendPrompt, conversation.messages.length, sendMessage]);

  const addFiles = useCallback((files: File[]) => {
    const next: PendingAttachment[] = [];
    for (const file of files) {
      if (attachmentsRef.current.length + next.length >= 6) {
        toast.info("单次最多添加 6 个附件");
        break;
      }
      const isImage = /^image\/(png|jpe?g|webp)$/i.test(file.type);
      if (!isImage) {
        toast.info(`当前仅支持上传 PNG/JPG/WebP 图片（已忽略：${file.name}）`);
        continue;
      }
      next.push({
        id: crypto.randomUUID(),
        file,
        kind: "image",
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (next.length) {
      setAttachments((prev) => [...prev, ...next]);
    }
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => {
      const hit = prev.find((a) => a.id === id);
      if (hit?.previewUrl) URL.revokeObjectURL(hit.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  const handleSubmitPayload = useCallback(
    (payload: PromptPayload) => {
      if (isRunning || submitting) return;
      const text = payload.text.trim();
      if (!text) return;
      const currentFiles = [...attachmentsRef.current];
      editorRef.current?.clear();
      setHasContent(false);
      setRefCount(0);
      setAttachments([]);
      void sendMessage(text, payload.references, currentFiles).finally(() => {
        for (const att of currentFiles) {
          if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
        }
      });
    },
    [isRunning, submitting, sendMessage],
  );

  const handleEditorChange = useCallback((payload: PromptPayload) => {
    setHasContent(payload.text.trim().length > 0);
    setRefCount(payload.references.length);
  }, []);

  const cardActions = useMemo<AgentCardActions>(
    () => ({
      disabled: isRunning || submitting,
      onAnswerChoices: (answers, replyText) => {
        if (isRunning || submitting || !answers.length) return;
        const answeredAt = new Date().toISOString();
        const stamped = answers.map((item) => ({
          cardId: item.cardId,
          selectedIds: item.selectedIds,
          selectedLabels: item.selectedLabels,
          ...(item.customText ? { customText: item.customText } : {}),
          answeredAt,
        }));
        const byId = new Map(
          stamped.map((item) => [
            item.cardId,
            {
              selectedIds: item.selectedIds,
              selectedLabels: item.selectedLabels,
              ...(item.customText ? { customText: item.customText } : {}),
              answeredAt: item.answeredAt,
            },
          ]),
        );
        const patchCard = (card: AgentCard): AgentCard => {
          if (card.type !== "choice") return card;
          const answered = byId.get(card.id);
          return answered ? { ...card, answered } : card;
        };
        setMessages((prev) =>
          prev.map((msg) =>
            msg.role === "assistant"
              ? {
                  ...msg,
                  ...(msg.cards ? { cards: msg.cards.map(patchCard) } : {}),
                  ...(msg.parts
                    ? {
                        parts: msg.parts.map((p) =>
                          p.type === "card"
                            ? { ...p, card: patchCard(p.card) }
                            : p,
                        ),
                      }
                    : {}),
                }
              : msg,
          ),
        );
        void api
          .answerConversationCards(personaId, conversation.id, stamped)
          .catch(() => {})
          .finally(() => {
            void sendMessage(replyText);
          });
      },
      onQuoteReference: (reference) => {
        editorRef.current?.insertReference(reference);
      },
      onQuickPrompt: (text, refs) => {
        void sendMessage(text, refs ?? []);
      },
      onSwitchPersona: (targetId) => {
        void reloadPersonas().then(() => {
          selectPersona(targetId);
          toast.success("已切换创作画像");
        });
      },
    }),
    [
      isRunning,
      submitting,
      personaId,
      conversation.id,
      sendMessage,
      reloadPersonas,
      selectPersona,
    ],
  );

  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]!.role === "assistant") return messages[i]!.id;
    }
    return "";
  }, [messages]);

  return (
    <div className="aui-thread">
      <div
        className="aui-viewport"
        ref={viewportRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          stickToBottomRef.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 90;
        }}
      >
        {messages.length === 0 ? (
          <div className="aui-empty">
            <div className="agent-welcome-mark">
              <img src="/brand/maitian.png" alt="" />
            </div>
            <h2>今天准备创作什么？</h2>
            <p>查笔记、聊着建画像、丢链接拆文案、看日历排期，输入 @ 引用任意内容。</p>
            <div className="suggestion-grid">
              {WELCOME_SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion.label}
                  type="button"
                  className="suggestion"
                  onClick={() => void sendMessage(suggestion.text)}
                >
                  <SparkleIcon size={16} />
                  <span>{suggestion.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message) =>
            message.role === "user" ? (
              <div className="aui-message" key={message.id}>
                <div className="aui-message-bubble aui-user">
                  <UserMessageWithRefs
                    text={message.content}
                    references={message.references}
                  />
                  {message.images?.length ? (
                    <div className="agent-msg-img-grid">
                      {message.images.map((src, idx) => (
                        <button
                          key={`${message.id}-img-${idx}`}
                          type="button"
                          className="agent-msg-img-btn"
                          title="点击放大查看图片"
                          onClick={() => setPreviewImage(src)}
                        >
                          <img src={src} alt="" loading="lazy" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <AssistantMessageView
                key={message.id}
                message={message}
                isLastAssistant={message.id === lastAssistantId}
                isRunning={isRunning}
                errorText={
                  message.id === lastAssistantId ? runError : undefined
                }
                actions={cardActions}
                onRegenerate={() => void regenerateLast()}
              />
            ),
          )
        )}
      </div>

      <div className="agent-composer-shell">
        <div className="aui-composer agent-composer-compact">
          {attachments.length ? (
            <div className="agent-att-strip">
              {attachments.map((att) =>
                att.kind === "image" && att.previewUrl ? (
                  <div className="agent-att-img" key={att.id}>
                    <img
                      src={att.previewUrl}
                      alt=""
                      title="点击查看大图"
                      onClick={() => setPreviewImage(att.previewUrl!)}
                    />
                    <button
                      type="button"
                      className="agent-att-img-rm"
                      aria-label="移除图片"
                      onClick={() => removeAttachment(att.id)}
                    >
                      <XIcon size={11} weight="bold" />
                    </button>
                  </div>
                ) : (
                  <div
                    className="agent-att-file"
                    key={att.id}
                    title={att.file.name}
                  >
                    <FileIcon size={15} weight="duotone" />
                    <span className="agent-att-file-meta">
                      <b>{att.file.name}</b>
                      <small>{formatBytes(att.file.size)}</small>
                    </span>
                    <button
                      type="button"
                      className="agent-attachment-remove"
                      aria-label={`移除附件：${att.file.name}`}
                      onClick={() => removeAttachment(att.id)}
                    >
                      <XIcon size={11} />
                    </button>
                  </div>
                ),
              )}
            </div>
          ) : null}

          <AgentPromptEditor
            ref={editorRef}
            personaId={personaId}
            disabled={isRunning || submitting}
            onChange={handleEditorChange}
            onSubmit={handleSubmitPayload}
            onPasteImages={addFiles}
          />

          <div className="agent-composer-controls">
            <div className="agent-composer-tools">
              <button
                type="button"
                className="agent-ref-trigger-btn"
                disabled={isRunning || submitting}
                title="插入 @ 引用（内容库、历史作品、发布期数、对标、情报、洞察）"
                onClick={() => editorRef.current?.openPicker()}
              >
                <AtIcon size={13} weight="bold" />
                引用{refCount ? ` (${refCount})` : ""}
              </button>
              <button
                type="button"
                className="ui-icon-button"
                aria-label="添加图片附件"
                title="添加图片附件"
                disabled={isRunning || submitting}
                onClick={() => fileInputRef.current?.click()}
              >
                <PaperclipIcon size={17} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = "";
                  addFiles(files);
                }}
              />
              <span>
                {isRunning
                  ? "后端持续运行中，切页或刷新不中断"
                  : "支持粘贴图片 · 引用块退格整块删除"}
              </span>
            </div>
            <span className="agent-composer-hint">
              Enter 发送 · Shift + Enter 换行
            </span>
            {isRunning ? (
              <button
                type="button"
                className="aui-send aui-stop"
                aria-label="停止生成"
                title="停止生成"
                onClick={() => void stopRun()}
              >
                <StopIcon size={16} weight="fill" />
              </button>
            ) : (
              <button
                type="button"
                className="aui-send"
                disabled={!hasContent || submitting}
                aria-label="发送消息"
                title="发送消息"
                onClick={() => {
                  if (editorRef.current) {
                    handleSubmitPayload(editorRef.current.getPayload());
                  }
                }}
              >
                {submitting ? (
                  <CircleNotchIcon size={17} className="is-spinning" />
                ) : (
                  <ArrowUpIcon size={19} weight="bold" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {previewImage ? (
        <Modal title="查看图片" onClose={() => setPreviewImage(null)}>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <img
              src={previewImage}
              alt=""
              style={{
                maxWidth: "100%",
                maxHeight: "72vh",
                borderRadius: 12,
                objectFit: "contain",
              }}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function AgentWorkspace({
  personaId,
  contentId,
  conversationId,
  mode,
}: {
  personaId: string;
  contentId?: number;
  conversationId?: string;
  mode?: "create-persona" | "edit-persona";
}) {
  const navigate = useNavigate();
  const [historyCollapsed, setHistoryCollapsed] = useState(
    () => window.matchMedia("(max-width: 760px)").matches,
  );
  const [historyQuery, setHistoryQuery] = useState("");
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [runningIds, setRunningIds] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [autoSend, setAutoSend] = useState<{ id: string; text: string } | null>(
    null,
  );
  const loadId = useRef(0);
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

  const handleRunningChange = useCallback((id: string, running: boolean) => {
    setRunningIds((prev) => {
      const has = prev.has(id);
      if (has === running) return prev;
      const next = new Set(prev);
      if (running) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // 拉取后端正在运行中的会话 ID（刷新/切页后侧边栏立即标出呼吸灯）
  useEffect(() => {
    let active = true;
    const poll = () => {
      void api
        .runningConversations(personaId)
        .then((res) => {
          if (active) setRunningIds(new Set(res.conversationIds));
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [personaId]);

  const create = async () => {
    setBusy(true);
    try {
      const value = await request<Conversation>(conversationPath(personaId), {
        method: "POST",
      });
      saved(value);
      setSelected(value.id);
      navigate("/agent?conversation=" + value.id, { replace: true });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const open = (id: string) => {
    if (id === selected) return;
    setSelected(id);
    if (window.matchMedia("(max-width: 760px)").matches)
      setHistoryCollapsed(true);
    navigate("/agent?conversation=" + id, { replace: true });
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
        } else if (mode && !conversationId) {
          const value = await request<Conversation>(
            conversationPath(personaId),
            { method: "POST", signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          setItems([
            value,
            ...result.items.filter((item) => item.id !== value.id),
          ]);
          setSelected(value.id);
          setAutoSend({
            id: value.id,
            text:
              mode === "create-persona"
                ? "我想通过对话新建一个创作画像，请分步用选项卡片问我几个关键问题，最后给我摘要确认后再创建。"
                : "请先读取我当前创作画像的配置，指出可以优化或缺失的地方，再用选项卡片一步步帮我完善更新。",
          });
          navigate("/agent?conversation=" + value.id, { replace: true });
        } else {
          setItems(result.items);
          setSelected(
            result.items.find((item) => item.id === conversationId)?.id ??
              result.items[0]?.id ??
              null,
          );
        }
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) toast.error(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [personaId, contentId, conversationId, mode, navigate]);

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
        }
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted && id === loadId.current)
          toast.error(reason.message);
      });
    return () => controller.abort();
  }, [personaId, selected]);

  const submitRename = async () => {
    if (!renaming || !renaming.title.trim()) return;
    setBusy(true);
    try {
      const updated = await request<Conversation>(
        conversationPath(personaId, renaming.id),
        {
          method: "PATCH",
          body: JSON.stringify({ title: renaming.title.trim() }),
        },
      );
      setItems((prev) =>
        prev.map((row) =>
          row.id === updated.id
            ? {
                ...row,
                title: updated.title,
                revision: updated.revision,
                updatedAt: updated.updatedAt,
              }
            : row,
        ),
      );
      setConversation((curr) =>
        curr && curr.id === updated.id
          ? { ...curr, title: updated.title, revision: updated.revision }
          : curr,
      );
      setRenaming(null);
      toast.success("已重命名对话");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const removeSelectedBatch = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`确认删除选中的 ${selectedIds.length} 条历史对话？`))
      return;
    setBusy(true);
    try {
      for (const id of selectedIds) {
        removedIds.current.add(id);
        await request(conversationPath(personaId, id), { method: "DELETE" });
      }
      const idSet = new Set(selectedIds);
      const next = items.filter((item) => !idSet.has(item.id));
      setItems(next);
      setSelectedIds([]);
      setSelectMode(false);
      if (selected && idSet.has(selected)) {
        const nextId = next[0]?.id ?? null;
        setSelected(nextId);
        navigate(nextId ? "/agent?conversation=" + nextId : "/agent", {
          replace: true,
        });
      }
      toast.success(`已删除 ${idSet.size} 条对话`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    setBusy(true);
    try {
      removedIds.current.add(target.id);
      await request(conversationPath(personaId, target.id), {
        method: "DELETE",
      });
      const next = items.filter((item) => item.id !== target.id);
      setItems(next);
      setDeleting(null);
      if (selected === target.id) {
        const nextId = next[0]?.id ?? null;
        setSelected(nextId);
        navigate(nextId ? "/agent?conversation=" + nextId : "/agent", {
          replace: true,
        });
      }
      toast.success("已删除对话");
    } catch (reason) {
      removedIds.current.delete(target.id);
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const keyword = historyQuery.trim().toLowerCase();
    if (!keyword) return items;
    return items.filter((item) => item.title.toLowerCase().includes(keyword));
  }, [items, historyQuery]);

  const groups = useMemo(() => groupConversations(filtered), [filtered]);
  const activeSummary = items.find((item) => item.id === selected);

  return (
    <div
      className={
        "agent-layout" + (historyCollapsed ? " history-collapsed" : "")
      }
    >
      <aside className="agent-history" aria-label="历史对话">
        <div className="agent-history-top">
          <Button
            className="agent-new"
            size="sm"
            disabled={busy}
            onClick={() => void create()}
          >
            <PlusIcon size={15} />
            新对话
          </Button>
          {items.length > 0 ? (
            <IconButton
              label={selectMode ? "退出批量选择" : "批量管理对话"}
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedIds([]);
              }}
            >
              <CheckSquareIcon size={16} />
            </IconButton>
          ) : null}
          <IconButton
            label="收起历史对话"
            onClick={() => setHistoryCollapsed(true)}
          >
            <SidebarSimpleIcon size={16} />
          </IconButton>
        </div>

        <SearchBox
          value={historyQuery}
          onChange={setHistoryQuery}
          placeholder="搜索对话…"
        />

        {selectMode ? (
          <div
            className="row"
            style={{
              justifyContent: "space-between",
              padding: "4px 2px 6px",
              fontSize: 11.5,
            }}
          >
            <span className="faint">已选 {selectedIds.length} 条</span>
            <Button
              size="sm"
              variant="danger"
              disabled={busy || !selectedIds.length}
              onClick={() => void removeSelectedBatch()}
            >
              删除所选
            </Button>
          </div>
        ) : null}

        <div className="agent-history-list">
          {groups.length ? (
            groups.map((group) => (
              <div className="agent-history-group" key={group.label}>
                <div className="agent-history-label">{group.label}</div>
                {group.items.map((item) => {
                  const isItemRunning = runningIds.has(item.id);
                  const checked = selectedIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      className={
                        "agent-history-row" +
                        (item.id === selected ? " on" : "")
                      }
                    >
                      {selectMode ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`选择对话：${item.title}`}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked
                                ? [...prev, item.id]
                                : prev.filter((x) => x !== item.id),
                            )
                          }
                        />
                      ) : null}
                      <button
                        type="button"
                        className="agent-history-item"
                        onClick={() => open(item.id)}
                      >
                        {isItemRunning ? (
                          <span
                            className="agent-live-dot"
                            title="后端正在生成中"
                          />
                        ) : (
                          <ChatCircleIcon size={15} />
                        )}
                        <span className="truncate">{item.title}</span>
                      </button>
                      {!selectMode ? (
                        <div className="agent-history-actions">
                          <IconButton
                            label="重命名"
                            onClick={() =>
                              setRenaming({ id: item.id, title: item.title })
                            }
                          >
                            <PencilSimpleIcon size={13} />
                          </IconButton>
                          <IconButton
                            label="删除"
                            onClick={() => setDeleting(item)}
                          >
                            <TrashIcon size={13} />
                          </IconButton>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="agent-history-empty">
              {loading ? "加载中…" : historyQuery ? "没有匹配的对话" : "还没有历史对话"}
            </div>
          )}
        </div>
      </aside>

      <section className="agent-chat">
        <header className="agent-chat-header">
          {historyCollapsed ? (
            <IconButton
              label="展开历史对话"
              onClick={() => setHistoryCollapsed(false)}
            >
              <SidebarSimpleIcon size={17} />
            </IconButton>
          ) : null}
          <span>{activeSummary?.title ?? "新对话"}</span>
          {selected && runningIds.has(selected) ? (
            <small className="agent-header-live">
              <span className="agent-live-dot" /> 后端生成中
            </small>
          ) : (
            <small>后端自动持久化</small>
          )}
        </header>

        {conversation ? (
          <ChatThread
            key={conversation.id}
            personaId={personaId}
            conversation={conversation}
            contentId={contentId}
            initialPrompt={
              prompt?.id === conversation.id ? prompt.text : undefined
            }
            autoSendPrompt={
              autoSend?.id === conversation.id ? autoSend.text : undefined
            }
            onConversationUpdated={saved}
            onRunningChange={handleRunningChange}
          />
        ) : (
          <div className="aui-empty">
            <div className="agent-welcome-mark">
              <img src="/brand/maitian.png" alt="" />
            </div>
            <h2>{loading ? "正在加载对话…" : "开始一段新对话"}</h2>
            {!loading ? (
              <Button variant="primary" disabled={busy} onClick={() => void create()}>
                <PlusIcon size={15} /> 新建对话
              </Button>
            ) : null}
          </div>
        )}
      </section>

      {renaming ? (
        <Modal
          title="重命名对话"
          onClose={() => {
            if (!busy) setRenaming(null);
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitRename();
            }}
            style={{ display: "grid", gap: 12 }}
          >
            <input
              autoFocus
              maxLength={60}
              className="ops-form-input"
              value={renaming.title}
              onChange={(e) =>
                setRenaming({ ...renaming, title: e.target.value })
              }
            />
            <div className="modal-actions">
              <Button disabled={busy} onClick={() => setRenaming(null)}>
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !renaming.title.trim()}
              >
                保存标题
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      {deleting ? (
        <Modal
          title="删除对话"
          onClose={() => {
            if (!busy) setDeleting(null);
          }}
        >
          <p>确认从历史列表中移除「{deleting.title}」？</p>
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
  const params = new URLSearchParams(location.search);
  const contentId = Number(params.get("content")) || undefined;
  const conversationId = params.get("conversation") || undefined;
  const rawMode = params.get("mode");
  const mode =
    rawMode === "create-persona" || rawMode === "edit-persona"
      ? rawMode
      : undefined;

  return current ? (
    <AgentWorkspace
      key={current.id}
      personaId={current.id}
      contentId={contentId}
      conversationId={conversationId}
      mode={mode}
    />
  ) : (
    <Empty>{loading ? "正在加载画像…" : "先创建画像。"}</Empty>
  );
}
