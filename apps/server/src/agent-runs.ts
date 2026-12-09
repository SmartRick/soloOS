import { randomUUID } from "node:crypto";
import type { AgentStreamEvent } from "@maitian/agent";
import { ConversationRepository } from "@maitian/db";
import type {
  AgentCard,
  AgentMessagePart,
  AgentReference,
  AgentRunSnapshot,
  Conversation,
  ConversationMessage,
} from "@maitian/shared";
import type { AppContext } from "./context.js";

export type RunSubscriberEvent =
  | { type: "snapshot"; run: AgentRunSnapshot }
  | {
      type: "meta";
      event: "personas_changed" | "episodes_changed" | "library_changed";
      personaId?: string;
    }
  | { type: "done"; run: AgentRunSnapshot }
  | { type: "error"; run: AgentRunSnapshot; message: string }
  | { type: "cancelled"; run: AgentRunSnapshot };

type Subscriber = (event: RunSubscriberEvent) => void;

interface ManagedRun {
  snapshot: AgentRunSnapshot;
  controller: AbortController;
  subscribers: Set<Subscriber>;
  lastPersistedAt: number;
  persistTimer: NodeJS.Timeout | null;
  cleanupTimer: NodeJS.Timeout | null;
  prevFullText: string;
}

export class ConversationRunConflictError extends Error {
  constructor() {
    super("当前对话仍在生成中，请等待完成或先点击停止");
    this.name = "ConversationRunConflictError";
  }
}

export function summarizeToolArgs(args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const record = args as Record<string, unknown>;
  const keys = [
    "query",
    "url",
    "name",
    "title",
    "question",
    "month",
    "schedule",
    "platform",
    "episodeId",
    "itemId",
    "benchmarkId",
    "sort",
  ];
  const snippets: string[] = [];
  for (const key of keys) {
    const val = record[key];
    if (val === undefined || val === null || val === "") continue;
    const str =
      typeof val === "string"
        ? val.trim()
        : typeof val === "number" || typeof val === "boolean"
          ? String(val)
          : "";
    if (!str) continue;
    const clipped = str.length > 42 ? `${str.slice(0, 42)}…` : str;
    snippets.push(clipped);
    if (snippets.length >= 2) break;
  }
  if (!snippets.length && Array.isArray(record.items)) {
    snippets.push(`${record.items.length} 项`);
  }
  return snippets.length ? snippets.join(" · ").slice(0, 220) : undefined;
}

function closeOpenThinking(parts: AgentMessagePart[]): void {
  const last = parts[parts.length - 1];
  if (last && last.type === "thinking" && !last.done) {
    if (!last.text.trim()) parts.pop();
    else last.done = true;
  }
}

export function applyStreamEventToParts(
  parts: AgentMessagePart[],
  cards: AgentCard[],
  event: AgentStreamEvent,
  prevFullText: string,
): { text: string } {
  if (event.type === "thinking") {
    if (event.phase === "start") {
      closeOpenThinking(parts);
      parts.push({ type: "thinking", text: "", done: false });
      return { text: prevFullText };
    }
    if (event.phase === "delta" && event.delta) {
      const last = parts[parts.length - 1];
      if (last && last.type === "thinking" && !last.done) {
        last.text += event.delta;
      } else {
        parts.push({ type: "thinking", text: event.delta, done: false });
      }
      return { text: prevFullText };
    }
    if (event.phase === "end") {
      const last = parts[parts.length - 1];
      if (last && last.type === "thinking") {
        if (!last.text && event.text) last.text = event.text;
        if (!last.text.trim()) parts.pop();
        else last.done = true;
      } else if (event.text?.trim()) {
        parts.push({ type: "thinking", text: event.text, done: true });
      }
      return { text: prevFullText };
    }
    return { text: prevFullText };
  }

  if (event.type === "tool") {
    closeOpenThinking(parts);
    const callId = event.callId || event.name;
    if (event.phase === "start") {
      parts.push({
        type: "tool",
        callId,
        name: event.name,
        phase: "start",
        argsSummary: summarizeToolArgs(event.args),
      });
    } else {
      let targetIdx = -1;
      for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i]!;
        if (part.type === "tool" && part.callId === callId) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx < 0) {
        for (let i = parts.length - 1; i >= 0; i--) {
          const part = parts[i]!;
          if (
            part.type === "tool" &&
            part.name === event.name &&
            part.phase === "start"
          ) {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx >= 0) {
        const existing = parts[targetIdx] as Extract<
          AgentMessagePart,
          { type: "tool" }
        >;
        parts[targetIdx] = {
          ...existing,
          phase: "end",
          isError: event.isError,
        };
      } else {
        parts.push({
          type: "tool",
          callId,
          name: event.name,
          phase: "end",
          isError: event.isError,
        });
      }
    }
    return { text: prevFullText };
  }

  if (event.type === "card") {
    closeOpenThinking(parts);
    cards.push(event.card);
    parts.push({ type: "card", card: event.card });
    return { text: prevFullText };
  }

  if (event.type === "text") {
    closeOpenThinking(parts);
    const delta =
      typeof event.delta === "string"
        ? event.delta
        : event.text.startsWith(prevFullText)
          ? event.text.slice(prevFullText.length)
          : event.text;
    if (delta) {
      const last = parts[parts.length - 1];
      if (last && last.type === "text") {
        last.text += delta;
      } else {
        parts.push({ type: "text", text: delta });
      }
    }
    return { text: event.text };
  }

  return { text: prevFullText };
}

function cloneSnapshot(snapshot: AgentRunSnapshot): AgentRunSnapshot {
  return {
    ...snapshot,
    parts: snapshot.parts.map((part) => ({ ...part })),
    cards: [...snapshot.cards],
  };
}

/**
 * 后端托管的 Agent 会话运行管理器：
 * - 独立于前端 HTTP/SSE 连接运行（刷新或切页不会中断执行）
 * - 实时累积有序 parts（thinking / tool / text / card）并增量落盘 SQLite
 * - 支持重连回放最新快照、实时订阅增量、显式取消与运行中会话列表查询
 */
export class ActiveAgentRunManager {
  private readonly runs = new Map<string, ManagedRun>();
  private readonly repo: ConversationRepository;

  constructor(private readonly ctx: AppContext) {
    this.repo = new ConversationRepository(ctx.db);
  }

  listRunningIds(personaId?: string): string[] {
    const ids: string[] = [];
    for (const [conversationId, entry] of this.runs.entries()) {
      if (entry.snapshot.status !== "running") continue;
      if (personaId && entry.snapshot.personaId !== personaId) continue;
      ids.push(conversationId);
    }
    return ids;
  }

  getActive(conversationId: string): AgentRunSnapshot | null {
    const entry = this.runs.get(conversationId);
    if (!entry) return null;
    return cloneSnapshot(entry.snapshot);
  }

  subscribe(conversationId: string, fn: Subscriber): () => void {
    const entry = this.runs.get(conversationId);
    if (!entry) return () => {};
    entry.subscribers.add(fn);
    return () => {
      entry.subscribers.delete(fn);
    };
  }

  cancel(conversationId: string): AgentRunSnapshot | null {
    const entry = this.runs.get(conversationId);
    if (!entry || entry.snapshot.status !== "running") return null;
    entry.controller.abort();
    return cloneSnapshot(entry.snapshot);
  }

  dispose(): void {
    for (const entry of this.runs.values()) {
      if (entry.persistTimer) clearTimeout(entry.persistTimer);
      if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer);
      if (entry.snapshot.status === "running") {
        entry.controller.abort();
      }
    }
    this.runs.clear();
  }

  /**
   * 清理因服务异常重启遗留在 SQLite 中的 status="running" 助手消息。
   */
  reconcileConversation(conversation: Conversation): Conversation {
    const active = this.runs.get(conversation.id);
    if (active && active.snapshot.status === "running") {
      return conversation;
    }
    const hasStale = conversation.messages.some(
      (msg) => msg.role === "assistant" && msg.status === "running",
    );
    if (!hasStale) return conversation;
    const cleaned = conversation.messages.map((msg) => {
      if (msg.role !== "assistant" || msg.status !== "running") return msg;
      const parts = msg.parts?.map((part) => {
        if (part.type === "thinking") return { ...part, done: true };
        if (part.type === "tool" && part.phase === "start")
          return { ...part, phase: "end" as const, isError: true };
        return part;
      });
      return {
        ...msg,
        status: (msg.content.trim() ? "done" : "cancelled") as
          | "done"
          | "cancelled",
        ...(parts ? { parts } : {}),
      };
    });
    return (
      this.repo.save(conversation.id, cleaned, conversation.revision) ?? {
        ...conversation,
        messages: cleaned,
      }
    );
  }

  answerChoiceCards(
    personaId: string,
    conversationId: string,
    answers: Array<{
      cardId: string;
      selectedIds: string[];
      selectedLabels: string[];
      customText?: string;
      answeredAt: string;
    }>,
  ): Conversation | null {
    const conv = this.repo.get(conversationId);
    if (!conv || conv.personaId !== personaId) return null;
    if (!answers.length) return conv;
    const byId = new Map(
      answers.map((item) => [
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
    const nextMessages = conv.messages.map((msg) => {
      if (msg.role !== "assistant") return msg;
      const nextCards = msg.cards?.map(patchCard);
      const nextParts = msg.parts?.map((part) =>
        part.type === "card" ? { ...part, card: patchCard(part.card) } : part,
      );
      return {
        ...msg,
        ...(nextCards ? { cards: nextCards } : {}),
        ...(nextParts ? { parts: nextParts } : {}),
      };
    });
    const entry = this.runs.get(conversationId);
    if (entry) {
      entry.snapshot.cards = entry.snapshot.cards.map(patchCard);
      entry.snapshot.parts = entry.snapshot.parts.map((part) =>
        part.type === "card" ? { ...part, card: patchCard(part.card) } : part,
      );
    }
    return this.repo.save(conversationId, nextMessages, conv.revision) ?? conv;
  }

  answerChoiceCard(
    personaId: string,
    conversationId: string,
    cardId: string,
    answered: {
      selectedIds: string[];
      selectedLabels: string[];
      customText?: string;
      answeredAt: string;
    },
  ): Conversation | null {
    return this.answerChoiceCards(personaId, conversationId, [
      { cardId, ...answered },
    ]);
  }

  startRun(options: {
    personaId: string;
    conversationId: string;
    content?: string;
    images?: string[];
    references?: AgentReference[];
    contentId?: number;
    regenerate?: boolean;
  }): { run: AgentRunSnapshot; conversation: Conversation } {
    const existing = this.runs.get(options.conversationId);
    if (existing && existing.snapshot.status === "running") {
      throw new ConversationRunConflictError();
    }
    if (existing?.cleanupTimer) {
      clearTimeout(existing.cleanupTimer);
      this.runs.delete(options.conversationId);
    }

    const rawConv = this.repo.get(options.conversationId);
    if (!rawConv || rawConv.personaId !== options.personaId) {
      throw new Error("对话不存在");
    }
    const conv = this.reconcileConversation(rawConv);
    const baseMessages = [...conv.messages];
    const now = new Date().toISOString();

    if (options.regenerate) {
      while (
        baseMessages.length &&
        baseMessages[baseMessages.length - 1]!.role === "assistant"
      ) {
        baseMessages.pop();
      }
      if (
        !baseMessages.length ||
        baseMessages[baseMessages.length - 1]!.role !== "user"
      ) {
        throw new Error("没有可重新生成的用户消息");
      }
    } else {
      const text = (options.content ?? "").trim();
      if (!text) throw new Error("消息内容不能为空");
      const userMsg: ConversationMessage = {
        id: `u-${randomUUID().slice(0, 12)}`,
        role: "user",
        content: text,
        ...(options.images?.length ? { images: options.images } : {}),
        ...(options.references?.length ? { references: options.references } : {}),
        createdAt: now,
      };
      baseMessages.push(userMsg);
    }

    const modelMessages = baseMessages.map((msg, idx) => ({
      role: msg.role,
      content: msg.content,
      images:
        idx === baseMessages.length - 1 && msg.role === "user"
          ? msg.images
          : undefined,
      references:
        idx === baseMessages.length - 1 && msg.role === "user"
          ? msg.references
          : undefined,
    }));

    const assistantMessageId = `a-${randomUUID().slice(0, 12)}`;
    const placeholder: ConversationMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      parts: [],
      status: "running",
      createdAt: now,
    };
    const seeded = [...baseMessages, placeholder];
    const saved = this.repo.save(conv.id, seeded, conv.revision);
    if (!saved) {
      throw new Error("保存对话失败，请稍后重试");
    }

    const snapshot: AgentRunSnapshot = {
      runId: randomUUID(),
      conversationId: conv.id,
      personaId: options.personaId,
      assistantMessageId,
      status: "running",
      text: "",
      parts: [],
      cards: [],
      startedAt: now,
      updatedAt: now,
      revision: saved.revision,
    };

    const entry: ManagedRun = {
      snapshot,
      controller: new AbortController(),
      subscribers: new Set(),
      lastPersistedAt: Date.now(),
      persistTimer: null,
      cleanupTimer: null,
      prevFullText: "",
    };
    this.runs.set(conv.id, entry);

    const broadcast = (evt: RunSubscriberEvent) => {
      for (const sub of [...entry.subscribers]) {
        try {
          sub(evt);
        } catch {
          entry.subscribers.delete(sub);
        }
      }
    };

    const persistNow = () => {
      if (entry.persistTimer) {
        clearTimeout(entry.persistTimer);
        entry.persistTimer = null;
      }
      const latest = this.repo.get(conv.id);
      if (!latest) return;
      const snap = entry.snapshot;
      const content =
        snap.text ||
        (snap.status === "done" && snap.cards.length ? "请查看下方卡片：" : "");
      const updatedMsgs = latest.messages.map((msg) =>
        msg.id === assistantMessageId
          ? {
              ...msg,
              content,
              parts: snap.parts.map((p) => ({ ...p })),
              ...(snap.cards.length ? { cards: [...snap.cards] } : {}),
              status: snap.status,
            }
          : msg,
      );
      const nextConv = this.repo.save(conv.id, updatedMsgs, latest.revision);
      if (nextConv) {
        snap.revision = nextConv.revision;
      }
      entry.lastPersistedAt = Date.now();
    };

    const schedulePersist = (immediate = false) => {
      if (immediate || Date.now() - entry.lastPersistedAt >= 1200) {
        persistNow();
        return;
      }
      if (!entry.persistTimer) {
        entry.persistTimer = setTimeout(() => {
          entry.persistTimer = null;
          persistNow();
        }, 1000);
      }
    };

    const finalize = (
      status: "done" | "error" | "cancelled",
      errorMessage?: string,
    ) => {
      closeOpenThinking(entry.snapshot.parts);
      if (status !== "done") {
        entry.snapshot.parts = entry.snapshot.parts.map((part) =>
          part.type === "tool" && part.phase === "start"
            ? { ...part, phase: "end" as const, isError: true }
            : part,
        );
      }
      if (status === "done" && !entry.snapshot.text && entry.snapshot.cards.length) {
        entry.snapshot.text = "请查看下方卡片：";
      }
      entry.snapshot.status = status;
      if (errorMessage) entry.snapshot.error = errorMessage;
      entry.snapshot.updatedAt = new Date().toISOString();
      persistNow();
      const finalSnap = cloneSnapshot(entry.snapshot);
      if (status === "done") broadcast({ type: "done", run: finalSnap });
      else if (status === "cancelled")
        broadcast({ type: "cancelled", run: finalSnap });
      else
        broadcast({
          type: "error",
          run: finalSnap,
          message: errorMessage || "Agent 执行失败",
        });
      entry.cleanupTimer = setTimeout(() => {
        if (this.runs.get(conv.id) === entry) {
          this.runs.delete(conv.id);
        }
      }, 30_000);
    };

    const handleStreamEvent = (event: AgentStreamEvent) => {
      if (event.type === "meta") {
        broadcast({
          type: "meta",
          event: event.event,
          personaId: event.personaId,
        });
        return;
      }
      if (event.type === "done" || event.type === "error") return;
      const res = applyStreamEventToParts(
        entry.snapshot.parts,
        entry.snapshot.cards,
        event,
        entry.prevFullText,
      );
      entry.prevFullText = res.text;
      entry.snapshot.text = res.text;
      entry.snapshot.updatedAt = new Date().toISOString();
      schedulePersist(event.type === "tool" || event.type === "card");
      broadcast({ type: "snapshot", run: cloneSnapshot(entry.snapshot) });
    };

    // 异步启动，不绑定任何 HTTP socket
    void (async () => {
      try {
        if (this.ctx.config.demo) {
          await this.runDemo(
            options.personaId,
            modelMessages[modelMessages.length - 1]!,
            entry.controller.signal,
            handleStreamEvent,
          );
          if (entry.controller.signal.aborted) finalize("cancelled");
          else finalize("done");
          return;
        }
        await this.ctx.agent.run({
          personaId: options.personaId,
          messages: modelMessages,
          contentId: options.contentId,
          signal: entry.controller.signal,
          onEvent: handleStreamEvent,
        });
        if (entry.controller.signal.aborted) finalize("cancelled");
        else finalize("done");
      } catch (error) {
        if (entry.controller.signal.aborted) {
          finalize("cancelled");
        } else {
          finalize(
            "error",
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    })();

    return { run: cloneSnapshot(snapshot), conversation: saved };
  }

  private async runDemo(
    personaId: string,
    lastMsg: { content: string; references?: AgentReference[] },
    signal: AbortSignal,
    emit: (event: AgentStreamEvent) => void,
  ): Promise<void> {
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        const timer = setTimeout(resolve, ms);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
    const persona = this.ctx.core.personas.get(personaId);
    const items = this.ctx.core.recommendations.list(personaId).slice(0, 3);
    const lastText = lastMsg.content;
    const lastRefs = lastMsg.references ?? [];

    emit({ type: "thinking", phase: "start" });
    emit({
      type: "thinking",
      phase: "delta",
      delta: `先确认当前画像「${persona?.name ?? personaId}」的上下文与本轮意图，再按需检索本地样例数据并组织结构化卡片回复。`,
    });
    await wait(240);
    if (signal.aborted) return;
    emit({ type: "thinking", phase: "end" });

    emit({
      type: "tool",
      phase: "start",
      callId: "demo-ctx-1",
      name: "persona_context",
      args: { name: persona?.name ?? personaId },
    });
    await wait(220);
    if (signal.aborted) return;
    emit({
      type: "tool",
      phase: "end",
      callId: "demo-ctx-1",
      name: "persona_context",
    });

    if (/新建画像|创建画像|建个画像|完善.*画像/.test(lastText)) {
      const intro =
        "好的！我们来用 3 个轻松的问题把画像建好（当前为**演示模式**，配置真实 AI 模型后确认即可自动写入画像库）。先定一下你的**主要赛道方向**吧：";
      emit({ type: "text", text: intro, delta: intro });
      emit({
        type: "card",
        card: {
          id: `demo-choice-${Date.now()}`,
          type: "choice",
          question: "你打算重点做哪个内容赛道？",
          hint: "可直接点选一个最接近的方向，或在下方输入自定义赛道。",
          mode: "single",
          allowCustom: true,
          customPlaceholder: "例如：独立开发出海 / 咖啡烘焙 / 职场 PPT",
          options: [
            {
              id: "ai",
              label: "AI 与效率工具",
              description: "测评、工作流教程、实战案例",
              recommended: true,
            },
            {
              id: "tech",
              label: "编程 / 产品与科技",
              description: "项目复盘、踩坑经验、软硬件测评",
            },
            {
              id: "life",
              label: "生活方式 / 知识成长",
              description: "读书笔记、思维方法、日常记录",
            },
            {
              id: "biz",
              label: "商业 / 副业与自媒体",
              description: "变现拆解、增长复盘、行业观察",
            },
          ],
        },
      });
      return;
    }

    const refNote = lastRefs.length
      ? `\n\n> 已识别本轮引用的 ${lastRefs.length} 项内容：${lastRefs.map((ref) => `\`${ref.label || ref.id}\``).join("、")}。`
      : "";
    const seg1 = `已读取「${persona?.name ?? personaId}」上下文，下面先拉取本地样例推荐内容（演示模式不消耗模型费用）。${refNote}`;
    emit({ type: "text", text: seg1, delta: seg1 });

    emit({
      type: "tool",
      phase: "start",
      callId: "demo-rec-2",
      name: "recommendations_list",
      args: { query: "最近推荐" },
    });
    await wait(240);
    if (signal.aborted) return;
    emit({
      type: "tool",
      phase: "end",
      callId: "demo-rec-2",
      name: "recommendations_list",
    });

    const postItems = items
      .filter((item) => Boolean(item.post))
      .map((item) => ({
        kind: "post" as const,
        platform: item.post!.platform,
        postId: item.post!.postId,
        title: item.post!.title || item.post!.postId,
        authorName: item.post!.authorName,
        coverUrl: item.post!.coverUrl || undefined,
        url: item.post!.url || undefined,
        publishedAt: item.post!.publishedAt,
        metrics: item.post!.metrics,
        reason: item.reasons.map((r) => r.label).join("；") || undefined,
      }));
    if (postItems.length) {
      emit({
        type: "card",
        card: {
          id: `demo-posts-${Date.now()}`,
          type: "collection",
          title: "样例推荐内容",
          subtitle: "支持 1 张全宽 · 2 张双列 · 3–6 张网格 · 超 6 张自动折叠",
          layout: "auto",
          items: postItems,
        },
      });
    }
    const seg2 = "\n\n你可以直接点选下方卡片继续体验，或在「系统与集成 → AI 与数据集成」配置真实大模型：";
    emit({ type: "text", text: seg1 + seg2, delta: seg2 });
    emit({
      type: "card",
      card: {
        id: `demo-next-${Date.now()}`,
        type: "choice",
        question: "接下来想先试哪项能力？",
        mode: "single",
        allowCustom: true,
        options: [
          {
            id: "persona",
            label: "对话式新建一个画像",
            value: "帮我通过对话新建一个创作画像",
          },
          {
            id: "notes",
            label: "查查我内容库里记过什么",
            value: "帮我查一下内容库里最近记了什么",
          },
          {
            id: "cal",
            label: "查看本月发布日历排期",
            value: "帮我看看本月的发布日历排期",
          },
        ],
      },
    });
  }
}
