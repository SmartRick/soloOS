import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { ConversationRepository } from "@maitian/db";
import {
  personaInputSchema,
  type AgentCard,
  type AgentMessagePart,
  type AgentRunSnapshot,
  type Conversation,
} from "@maitian/shared";
import {
  applyStreamEventToParts,
  summarizeToolArgs,
} from "../src/agent-runs.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createContext, type AppContext } from "../src/context.js";

const tempDirs: string[] = [];
let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;

async function boot(demo = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-agent-runs-"));
  tempDirs.push(dir);
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo,
    dataDir: dir,
    dbPath: path.join(dir, "maitian.db"),
    datax: { ...base.datax, apiKey: "" },
    agent: { ...base.agent, apiKey: "" },
    mcp: { token: "" },
  });
  app = await createApp(ctx);
  return { app, ctx, dir };
}

afterEach(async () => {
  await app?.close();
  ctx?.db.close();
  app = undefined;
  ctx = undefined;
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 6,
        retryDelay: 40,
      });
    }
  }
});

describe("agent persistent runs, ordered parts, and onboarding settings", () => {
  it("builds interleaved chronological message parts and concise tool args summaries", () => {
    expect(summarizeToolArgs({ query: "爆款标题", platform: "bilibili" })).toBe(
      "爆款标题 · bilibili",
    );
    expect(summarizeToolArgs({ items: [1, 2, 3] })).toBe("3 项");
    expect(summarizeToolArgs(null)).toBeUndefined();

    const parts: AgentMessagePart[] = [];
    const cards: AgentCard[] = [];
    let fullText = "";

    const feed = (event: Parameters<typeof applyStreamEventToParts>[2]) => {
      fullText = applyStreamEventToParts(parts, cards, event, fullText).text;
    };

    feed({ type: "thinking", phase: "start" });
    feed({ type: "thinking", phase: "delta", delta: "先查画像" });
    feed({ type: "thinking", phase: "delta", delta: "再看历史作品" });
    feed({ type: "tool", phase: "start", callId: "c1", name: "persona_context", args: { name: "主号" } });
    feed({ type: "tool", phase: "end", callId: "c1", name: "persona_context" });
    feed({ type: "text", text: "第一段结论。", delta: "第一段结论。" });
    feed({ type: "tool", phase: "start", callId: "c2", name: "library_search", args: { query: "AI" } });
    feed({ type: "tool", phase: "end", callId: "c2", name: "library_search", isError: false });
    const choiceCard: AgentCard = {
      id: "choice-1",
      type: "choice",
      question: "选一个方向？",
      mode: "single",
      options: [
        { id: "a", label: "方向 A" },
        { id: "b", label: "方向 B" },
      ],
    };
    feed({ type: "card", card: choiceCard });
    feed({
      type: "text",
      text: "第一段结论。第二段总结。",
      delta: "第二段总结。",
    });

    expect(parts.map((p) => p.type)).toEqual([
      "thinking",
      "tool",
      "text",
      "tool",
      "card",
      "text",
    ]);
    expect(parts[0]).toEqual({
      type: "thinking",
      text: "先查画像再看历史作品",
      done: true,
    });
    expect(parts[1]).toEqual({
      type: "tool",
      callId: "c1",
      name: "persona_context",
      phase: "end",
      argsSummary: "主号",
      isError: undefined,
    });
    expect(parts[2]).toEqual({ type: "text", text: "第一段结论。" });
    expect(parts[5]).toEqual({ type: "text", text: "第二段总结。" });
    expect(cards).toHaveLength(1);
    expect(fullText).toBe("第一段结论。第二段总结。");
  });

  it("executes detached demo runs, persists ordered parts, and answers choice cards", async () => {
    const { app, ctx } = await boot(true);
    const persona = ctx.core.personas.list()[0]!;

    const createdRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations`,
      payload: { title: "持久化测试" },
    });
    expect(createdRes.statusCode).toBe(201);
    const conv = createdRes.json<Conversation>();

    const startRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${conv.id}/runs`,
      payload: { content: "帮我新建画像" },
    });
    expect(startRes.statusCode).toBe(202);
    const started = startRes.json<{
      run: AgentRunSnapshot;
      conversation: Conversation;
    }>();
    expect(started.run.status).toBe("running");
    expect(started.conversation.messages).toHaveLength(2);
    expect(started.conversation.messages[1]?.status).toBe("running");

    // Duplicate concurrent run rejected with 409
    const conflictRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${conv.id}/runs`,
      payload: { content: "重复发送" },
    });
    expect(conflictRes.statusCode).toBe(409);

    // Wait for detached run to finish in SQLite (no SSE client attached!)
    let finished: Conversation | undefined;
    await vi.waitFor(
      async () => {
        const res = await app.inject({
          method: "GET",
          url: `/api/personas/${persona.id}/conversations/${conv.id}`,
        });
        expect(res.statusCode).toBe(200);
        const body = res.json<Conversation>();
        expect(body.messages[1]?.status).toBe("done");
        finished = body;
      },
      { timeout: 3000, interval: 60 },
    );

    const assistant = finished!.messages[1]!;
    expect(assistant.parts?.map((p) => p.type)).toEqual([
      "thinking",
      "tool",
      "text",
      "card",
    ]);
    const card = assistant.cards?.[0];
    expect(card?.type).toBe("choice");

    const answerRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${conv.id}/cards/${card!.id}/answer`,
      payload: {
        selectedIds: ["ai"],
        selectedLabels: ["AI 与效率工具"],
      },
    });
    expect(answerRes.statusCode).toBe(200);
    const answeredConv = answerRes.json<Conversation>();
    const updatedCard = answeredConv.messages[1]?.cards?.[0];
    expect(updatedCard?.type === "choice" && updatedCard.answered?.selectedIds).toEqual([
      "ai",
    ]);
    const updatedPartCard = answeredConv.messages[1]?.parts?.find(
      (p) => p.type === "card",
    );
    expect(
      updatedPartCard?.type === "card" &&
        updatedPartCard.card.type === "choice" &&
        updatedPartCard.card.answered?.selectedLabels,
    ).toEqual(["AI 与效率工具"]);
  });

  it("cancels an active run and reconciles stale running messages after restart", async () => {
    const { app, ctx } = await boot(true);
    const persona = ctx.core.personas.list()[0]!;
    const repo = new ConversationRepository(ctx.db);
    const conv = repo.create(persona.id, "取消与恢复测试");

    const startRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${conv.id}/runs`,
      payload: { content: "看看最近推荐" },
    });
    expect(startRes.statusCode).toBe(202);

    const runningRes = await app.inject({
      method: "GET",
      url: `/api/personas/${persona.id}/conversations/running`,
    });
    expect(runningRes.statusCode).toBe(200);
    expect(
      runningRes.json<{ conversationIds: string[] }>().conversationIds,
    ).toContain(conv.id);

    const cancelRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${conv.id}/runs/cancel`,
    });
    expect(cancelRes.statusCode).toBe(200);

    await vi.waitFor(
      async () => {
        const res = await app.inject({
          method: "GET",
          url: `/api/personas/${persona.id}/conversations/${conv.id}`,
        });
        expect(res.json<Conversation>().messages[1]?.status).toBe("cancelled");
      },
      { timeout: 2000, interval: 50 },
    );

    // Simulate stale "running" assistant message persisted prior to a crash/restart
    const staleConv = repo.create(persona.id, "模拟崩溃遗留");
    repo.save(
      staleConv.id,
      [
        {
          id: "u1",
          role: "user",
          content: "hi",
          createdAt: new Date().toISOString(),
        },
        {
          id: "a1",
          role: "assistant",
          content: "半截内容",
          status: "running",
          parts: [
            { type: "thinking", text: "思路", done: false },
            { type: "tool", callId: "t1", name: "library_list", phase: "start" },
            { type: "text", text: "半截内容" },
          ],
          createdAt: new Date().toISOString(),
        },
      ],
      staleConv.revision,
    );

    const healedRes = await app.inject({
      method: "GET",
      url: `/api/personas/${persona.id}/conversations/${staleConv.id}`,
    });
    expect(healedRes.statusCode).toBe(200);
    const healedMsg = healedRes.json<Conversation>().messages[1]!;
    expect(healedMsg.status).toBe("done");
    expect(healedMsg.parts?.[0]).toEqual({
      type: "thinking",
      text: "思路",
      done: true,
    });
    expect(healedMsg.parts?.[1]).toEqual({
      type: "tool",
      callId: "t1",
      name: "library_list",
      phase: "end",
      isError: true,
    });
  });

  it("persists onboarding intent and selected platforms via settings API and exposes them on board health", async () => {
    const { app, ctx } = await boot(false);
    ctx.core.personas.create(
      personaInputSchema.parse({
        id: "ob-p1",
        name: "测试画像",
        niche: "效率工具",
        goal: "涨粉",
      }),
    );

    const putRes = await app.inject({
      method: "PUT",
      url: "/api/publish/settings",
      payload: {
        onboarding: {
          intent: "monitor",
          platforms: ["bilibili", "xhs", "bilibili"],
          completed: true,
        },
      },
    });
    expect(putRes.statusCode).toBe(200);

    const boardRes = await app.inject({
      method: "GET",
      url: "/api/publish/legacy/board",
    });
    expect(boardRes.statusCode).toBe(200);
    const board = boardRes.json<{
      health: {
        onboarding?: {
          intent: string;
          platforms: string[];
          completed?: boolean;
        } | null;
      };
    }>();
    expect(board.health.onboarding).toEqual({
      intent: "monitor",
      platforms: ["bilibili", "xhs"],
      completed: true,
    });
  });
});
