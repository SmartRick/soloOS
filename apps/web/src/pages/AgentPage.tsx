import { useMemo } from "react";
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
import { Empty, PageHead } from "../components/ui";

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
        <div className="aui-message-bubble">
          <MessagePrimitive.Parts />
        </div>
      </MessagePrimitive.If>
      <MessagePrimitive.If assistant>
        <div className="aui-message-bubble">
          <MessagePrimitive.Parts />
        </div>
      </MessagePrimitive.If>
    </MessagePrimitive.Root>
  );
}

function ChatRuntime({ personaId }: { personaId: string }) {
  const adapter = useMemo(() => createAdapter(personaId), [personaId]);
  const runtime = useLocalRuntime(adapter, { maxSteps: 4 });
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
                  <div className="suggestion" key={suggestion}>
                    {suggestion}
                  </div>
                ))}
              </div>
            </div>
          </ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages>{() => <ChatMessage />}</ThreadPrimitive.Messages>
        </ThreadPrimitive.Viewport>
        <ComposerPrimitive.Root className="aui-composer">
          <ComposerPrimitive.Input className="aui-input" placeholder="问 Agent：今天有什么值得写的内容？" rows={1} />
          <ComposerPrimitive.Send className="aui-send">发送</ComposerPrimitive.Send>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

export function AgentPage() {
  const { current } = usePersona();
  return (
    <>
      <PageHead
        title="Agent 情报台"
        description="Agent 通过工具读取画像、对标账号、内容库、复盘和 DataXAPI 存档，再用自然语言回答。发布类动作仍需人工确认。"
      />
      <div className="chat-shell">
        {current ? <ChatRuntime key={current.id} personaId={current.id} /> : <Empty>先创建画像。</Empty>}
      </div>
    </>
  );
}
