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
  type ChatModelAdapter,
  type ThreadMessage,
} from "@assistant-ui/react";
import { usePersona } from "../state/persona";
import { Button, Empty, Modal } from "../components/ui";
import { api, request, PERSONAS_INVALIDATED } from "../api";
import { conversationPath, groupConversations } from "../conversations";
import { IconButton, SearchBox } from "../components/WorkspaceUi";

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

type ToolStep = {
  name: string;
  phase: "start" | "end" | "reset";
  isError?: boolean;
};
function createAdapter(
  personaId: string,
  onTool: (step: ToolStep) => void,
): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }) {
      onTool({ name: "", phase: "reset" });
      const payload = {
        personaId,
        messages: messages
          .filter(
            (message) =>
              message.role === "user" || message.role === "assistant",
          )
          .map((message) => ({
            role: message.role as "user" | "assistant",
            content: messageText(message),
          })),
      };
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

function ChatRuntime({
  personaId,
  conversation,
  onSaved,
  flush,
  initialPrompt,
}: {
  personaId: string;
  conversation: Conversation;
  onSaved: (value: ConversationSummary) => void;
  flush: RefObject<() => Promise<void>>;
  initialPrompt?: string;
}) {
  const [tools, setTools] = useState<ToolStep[]>([]);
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
    () => createAdapter(personaId, onTool),
    [personaId, onTool],
  );
  const runtime = useLocalRuntime(adapter, {
    maxSteps: 4,
    initialMessages: conversation.messages.map((message) => ({
      ...message,
      createdAt: new Date(message.createdAt),
    })),
  });
  useEffect(() => {
    if (initialPrompt) runtime.thread.composer.setText(initialPrompt);
  }, [initialPrompt, runtime]);
  const [saveError, setSaveError] = useState("");
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    let revision = conversation.revision;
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
            { method: "PATCH", body: JSON.stringify({ revision, messages }) },
          );
          revision = saved.revision;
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
                  benchmark_list: "查询对标账号",
                  posts_list: "检索内容",
                  archive_calls: "读取调用记录",
                  library_save: "保存到内容库",
                  library_list: "读取内容库",
                  insights_search: "检索历史洞察",
                  benchmark_sync: "同步账号",
                  benchmark_add: "添加对标",
                  spend_today: "读取花费",
                  insight_write: "保存洞察",
                  persona_list: "读取画像列表",
                  archive_media: "查询素材",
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
        <ComposerPrimitive.Root className="aui-composer">
          <ComposerPrimitive.Input
            className="aui-input"
            placeholder="描述你的问题，或继续完善一个创作想法…"
            rows={2}
          />
          <div className="agent-composer-controls">
            <span>Enter 发送 · Shift + Enter 换行</span>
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
              text: `请帮我继续完善这条内容，结合当前画像给出可执行的脚本或文案草稿。\n\n标题：${content.title}\n创作角度：${content.angle || "待补充"}\n现有备注与素材：\n${content.notes || "暂无"}`,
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
