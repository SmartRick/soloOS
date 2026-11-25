import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Conversation, ConversationMessage, ConversationSummary } from "@maitian/shared";
import { ChatCircleIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useLocalRuntime,
  type ChatModelAdapter,
  type ThreadMessage,
} from "@assistant-ui/react";
import { usePersona } from "../state/persona";
import { Button, Empty, Modal } from "../components/ui";
import { request, PERSONAS_INVALIDATED } from "../api";
import { conversationPath, groupConversations } from "../conversations";

function messageText(message: ThreadMessage): string {
  return message.content
    .filter((part): part is Extract<(typeof message.content)[number], { type: "text" }> => part.type === "text")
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

function createAdapter(personaId: string): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }) {
      const payload = {
        personaId,
        messages: messages
          .filter((message) => message.role === "user" || message.role === "assistant")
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
            window.dispatchEvent(new CustomEvent(PERSONAS_INVALIDATED, { detail: { personaId } }));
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
            const data = JSON.parse(parsed.data) as { text?: string; message?: string };
            if (parsed.event === "text" && data.text) {
              text = data.text;
              yield { content: [{ type: "text" as const, text }] };
            } else if (parsed.event === "error") {
              throw new Error(data.message ?? "Agent 执行失败");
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

function ChatMessage() {
  return (
    <MessagePrimitive.Root className="aui-message">
      <MessagePrimitive.If user>
        <div className="aui-message-bubble aui-user">
          <MessagePrimitive.Parts />
        </div>
      </MessagePrimitive.If>
      <MessagePrimitive.Error><span role="alert" className="agent-save-error">回答未完成，请重新发送。</span></MessagePrimitive.Error>
      <MessagePrimitive.If assistant>
        <div className="aui-message-bubble aui-assistant">
          <MessagePrimitive.Parts />
        </div>
      </MessagePrimitive.If>
    </MessagePrimitive.Root>
  );
}

function ChatRuntime({ personaId, conversation, onSaved, flush }: { personaId: string; conversation: Conversation; onSaved: (value: ConversationSummary) => void; flush: RefObject<() => Promise<void>> }) {
  const adapter = useMemo(() => createAdapter(personaId), [personaId]);
  const runtime = useLocalRuntime(adapter, { maxSteps: 4, initialMessages: conversation.messages.map((message) => ({ ...message, createdAt: new Date(message.createdAt) })) });
  const [saveError, setSaveError] = useState("");
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    let revision = conversation.revision;
    let signature = JSON.stringify(conversation.messages);
    let lastUser = conversation.messages.filter((message) => message.role === "user").at(-1)?.id;
    let queue = Promise.resolve();
    let active = true;
    let failure: Error | null = null;
    const save = (force = false) => {
      const state = runtime.thread.getState();
      const messages: ConversationMessage[] = state.messages.filter((message) => message.role === "user" || message.role === "assistant")
        .map((message) => ({ id: message.id, role: message.role as "user" | "assistant", content: messageText(message), createdAt: message.createdAt.toISOString() }))
        .filter((message) => message.content.length > 0);
      const user = messages.filter((message) => message.role === "user").at(-1)?.id;
      if (!force && state.isRunning && user === lastUser) return;
      const next = JSON.stringify(messages);
      if (!messages.length || next === signature) return;
      signature = next; lastUser = user;
      queue = queue.then(async () => {
        const saved = await request<Conversation>(conversationPath(personaId, conversation.id), { method: "PATCH", body: JSON.stringify({ revision, messages }) });
        revision = saved.revision;
        failure = null;
        onSaved(saved);
        if (active) setSaveError("");
      }).catch((error: unknown) => {
        failure = error instanceof Error ? error : new Error(String(error));
        if (signature === next) signature = "";
        if (active) setSaveError(error instanceof Error ? error.message : String(error));
      });
    };
    saveRef.current = () => save(true);
    const flushCurrent = async () => { save(true); await queue; if (failure) throw failure; };
    flush.current = flushCurrent;
    const unsubscribe = runtime.thread.subscribe(() => save());
    return () => {
      unsubscribe(); active = false;
      runtime.thread.cancelRun();
      save(true);
      if (flush.current === flushCurrent) flush.current = async () => { await queue; if (failure) throw failure; };
    };
  }, [runtime, conversation, personaId, onSaved, flush]);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="aui-thread">
        <ThreadPrimitive.Viewport className="aui-viewport">
          <ThreadPrimitive.Empty>
            <div className="aui-empty">
              <div style={{ fontSize: 18, fontWeight: 650, color: "var(--t1)" }}>问点什么</div>
              <div>Agent 会调用画像、对标账号、内容库和 DataXAPI 存档来回答，不会编造数字。</div>
              <div className="suggestion-grid">
                {[
                  "这个画像现在有哪些对标账号？各自的体量如何？",
                  "最近采集的内容里，哪些是低粉爆款？为什么？",
                  "帮我设计这个画像接下来 5 个选题方向",
                  "解释一下为什么最近这条内容数据好/差",
                ].map((suggestion) => (
                  <button className="suggestion" key={suggestion} onClick={() => runtime.thread.append({ role: "user", content: [{ type: "text", text: suggestion }] })}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages>{() => <ChatMessage />}</ThreadPrimitive.Messages>
        </ThreadPrimitive.Viewport>
        {saveError ? <div className="agent-save-error" role="alert">对话尚未保存：{saveError} <Button size="sm" onClick={() => saveRef.current()}>重试保存</Button></div> : null}
        <ComposerPrimitive.Root className="aui-composer">
          <ComposerPrimitive.Input className="aui-input" placeholder="问 Agent：今天有什么值得写的内容？" rows={1} />
          <ThreadPrimitive.If running={false}><ComposerPrimitive.Send className="aui-send">发送</ComposerPrimitive.Send></ThreadPrimitive.If>
          <ThreadPrimitive.If running><ComposerPrimitive.Cancel className="aui-send">停止</ComposerPrimitive.Cancel></ThreadPrimitive.If>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function AgentWorkspace({ personaId }: { personaId: string }) {
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const loadId = useRef(0);
  const flush = useRef<() => Promise<void>>(async () => {});
  const removedIds = useRef(new Set<string>());
  const saved = useCallback((value: ConversationSummary) => setItems((prev) => removedIds.current.has(value.id) ? prev : [...prev.filter((item) => item.id !== value.id), value].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))), []);
  const create = async () => {
    setBusy(true); setError("");
    try {
      await flush.current();
      const value = await request<Conversation>(conversationPath(personaId), { method: "POST" });
      saved(value); setSelected(value.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  const open = async (id: string) => {
    if (id === selected) return;
    setBusy(true);
    try { await flush.current(); setSelected(id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    const controller = new AbortController();
    void request<{ items: ConversationSummary[] }>(conversationPath(personaId), { signal: controller.signal }).then((result) => {
      setItems(result.items); setSelected(result.items[0]?.id ?? null); setError("");
    }).catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [personaId]);
  useEffect(() => {
    const id = ++loadId.current;
    setConversation(null);
    if (!selected) return;
    const controller = new AbortController();
    void request<Conversation>(conversationPath(personaId, selected), { signal: controller.signal }).then((value) => {
      if (id === loadId.current) { setConversation(value); setError(""); }
    }).catch((reason: Error) => { if (!controller.signal.aborted && id === loadId.current) setError(reason.message); });
    return () => controller.abort();
  }, [personaId, selected]);
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    removedIds.current.add(deleting.id);
    try {
      await request(conversationPath(personaId, deleting.id), { method: "DELETE" });
      const remaining = items.filter((item) => item.id !== deleting.id);
      setItems(remaining);
      if (selected === deleting.id) setSelected(remaining[0]?.id ?? null);
      setDeleting(null); setError("");
    } catch (reason) { removedIds.current.delete(deleting.id); setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return (
    <div className="agent-layout">
      <aside className="agent-history" aria-label="历史对话">
        <Button className="agent-new" onClick={() => void create()} disabled={busy}><PlusIcon size={17} />新建对话</Button>
        <div className="agent-history-list">
          {loading ? <Empty>加载中…</Empty> : null}
          {!loading && items.length === 0 ? <Empty>还没有历史对话</Empty> : null}
          {groupConversations(items).map((group) => <section className="agent-history-group" key={group.label}>
            <h2>{group.label}</h2>
            {group.items.map((item) => <div className={`agent-history-row ${item.id === selected ? "on" : ""}`} key={item.id}>
              <button className="agent-conversation" disabled={busy} onClick={() => void open(item.id)} aria-current={item.id === selected ? "true" : undefined}><ChatCircleIcon size={16} /><span>{item.title}</span></button>
              <button className="agent-delete" aria-label={`删除对话：${item.title}`} onClick={() => setDeleting(item)}><TrashIcon size={15} /></button>
            </div>)}
          </section>)}
        </div>
      </aside>
      <div className="agent-chat">
        {error ? <div className="error-box" role="alert">{error}</div> : null}
        {conversation ? <ChatRuntime key={conversation.id} personaId={personaId} conversation={conversation} onSaved={saved} flush={flush} /> : <div className="agent-start"><ChatCircleIcon size={36} /><p>{selected ? "加载对话…" : "开始一段新对话"}</p>{!selected ? <Button variant="primary" onClick={() => void create()} disabled={busy}>新建对话</Button> : null}</div>}
      </div>
      {deleting ? <Modal title="删除对话" subtitle={deleting.title} onClose={() => { if (!busy) setDeleting(null); }}><p>从历史列表中移除这段对话。</p><div className="modal-actions"><Button disabled={busy} onClick={() => setDeleting(null)}>取消</Button><Button variant="danger" disabled={busy} onClick={() => void remove()}>删除对话</Button></div></Modal> : null}
    </div>
  );
}

export function AgentPage() {
  const { current, loading } = usePersona();
  return current ? <AgentWorkspace key={current.id} personaId={current.id} /> : <Empty>{loading ? "正在加载画像…" : "先创建画像。"}</Empty>;
}
