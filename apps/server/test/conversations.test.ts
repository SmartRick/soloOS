import { afterEach, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext, type AppContext } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import { registerConversationRoutes } from "../src/routes/conversations.js";
import { HttpError } from "../src/http.js";
import { ConversationRepository } from "@maitian/db";

let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;
let dir: string | undefined;
afterEach(async () => { await app?.close(); ctx?.db.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

it("persists history per persona, rejects stale writes and never resurrects deleted conversations", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-conversations-"));
  const config = { ...loadConfig(), demo: true, dataDir: dir, dbPath: path.join(dir, "demo.db") };
  ctx = createContext(config);
  app = Fastify({ logger: false });
  app.setErrorHandler((error, _request, reply) => reply.code(error instanceof HttpError ? error.statusCode : 400).send({ message: (error as Error).message }));
  registerConversationRoutes(app, ctx);
  const base = "/api/personas/demo-novel/conversations";
  expect((await app.inject(base)).json().items).toHaveLength(3);
  const created = (await app.inject({ method: "POST", url: base })).json();
  const messages = [{ id: "user-1", role: "user", content: "黄金三章怎么写？", images: ["data:image/png;base64,iVBORw0KGgo="], createdAt: new Date().toISOString() }, { id: "assistant-1", role: "assistant", content: "先明确人物的目标。", createdAt: new Date().toISOString() }];
  const save = (revision: number) => app!.inject({ method: "PATCH", url: `${base}/${created.id}`, payload: { revision, messages } });
  const result = await save(0);
  expect(result.statusCode).toBe(200);
  expect(result.json().title).toBe("黄金三章怎么写？");
  expect(result.json().messages[0].images).toEqual(["data:image/png;base64,iVBORw0KGgo="]);
  expect(result.json().revision).toBe(1);
  expect((await save(0)).statusCode).toBe(409);
  expect((await app.inject(`/api/personas/demo-creator/conversations/${created.id}`)).statusCode).toBe(404);
  expect((await app.inject(`/api/personas/not-a-persona/conversations`)).statusCode).toBe(404);
  await app.close(); app = undefined; ctx.db.close();
  ctx = createContext(config);
  const repo = new ConversationRepository(ctx.db);
  expect(repo.get(created.id)?.messages).toEqual(messages);
  expect(repo.list("demo-novel")).toHaveLength(4);
  app = Fastify({ logger: false });
  app.setErrorHandler((error, _request, reply) => reply.code(error instanceof HttpError ? error.statusCode : 400).send({ message: (error as Error).message }));
  registerConversationRoutes(app, ctx);
  expect((await app.inject({ method: "DELETE", url: `${base}/${created.id}` })).statusCode).toBe(204);
  expect((await save(1)).statusCode).toBe(404);
  expect((await app.inject(base)).json().items).toHaveLength(3);
});

it("atomically persists multiple choice card answers in a single assistant turn", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-conversations-"));
  const config = { ...loadConfig(), demo: true, dataDir: dir, dbPath: path.join(dir, "demo.db") };
  ctx = createContext(config);
  app = Fastify({ logger: false });
  app.setErrorHandler((error, _request, reply) => reply.code(error instanceof HttpError ? error.statusCode : 400).send({ message: (error as Error).message }));
  registerConversationRoutes(app, ctx);

  const base = "/api/personas/demo-novel/conversations";
  const created = (await app.inject({ method: "POST", url: base })).json();
  const card1 = {
    id: "choice-q1",
    type: "choice" as const,
    question: "你的主要赛道是什么？",
    mode: "single" as const,
    options: [
      { id: "a", label: "网文写作" },
      { id: "b", label: "AI 效率" },
    ],
  };
  const card2 = {
    id: "choice-q2",
    type: "choice" as const,
    question: "想重点提升哪些环节？",
    mode: "multi" as const,
    options: [
      { id: "x", label: "选题灵感" },
      { id: "y", label: "开头钩子" },
    ],
  };
  const now = new Date().toISOString();
  const patchRes = await app.inject({
    method: "PATCH",
    url: `${base}/${created.id}`,
    payload: {
      revision: 0,
      messages: [
        { id: "u-1", role: "user", content: "帮我规划账号", createdAt: now },
        {
          id: "a-1",
          role: "assistant",
          content: "先确认两个问题：",
          cards: [card1, card2],
          parts: [
            { type: "card", card: card1 },
            { type: "text", text: "先确认两个问题：" },
            { type: "card", card: card2 },
          ],
          status: "done",
          createdAt: now,
        },
      ],
    },
  });
  expect(patchRes.statusCode).toBe(200);
  expect(patchRes.json().revision).toBe(1);

  const batchRes = await app.inject({
    method: "POST",
    url: `${base}/${created.id}/cards/answer`,
    payload: {
      answers: [
        { cardId: "choice-q1", selectedIds: ["a"], selectedLabels: ["网文写作"], answeredAt: now },
        {
          cardId: "choice-q2",
          selectedIds: ["x", "y"],
          selectedLabels: ["选题灵感", "开头钩子"],
          customText: "偏短视频口播",
          answeredAt: now,
        },
      ],
    },
  });
  expect(batchRes.statusCode).toBe(200);
  const updated = batchRes.json();
  // Single atomic save bumps revision exactly once (1 -> 2)
  expect(updated.revision).toBe(2);
  const assistant = updated.messages[1];
  expect(assistant.cards[0].answered).toMatchObject({ selectedIds: ["a"], selectedLabels: ["网文写作"] });
  expect(assistant.cards[1].answered).toMatchObject({
    selectedIds: ["x", "y"],
    selectedLabels: ["选题灵感", "开头钩子"],
    customText: "偏短视频口播",
  });
  expect(assistant.parts[0].card.answered.selectedIds).toEqual(["a"]);
  expect(assistant.parts[2].card.answered.selectedIds).toEqual(["x", "y"]);

  const badRes = await app.inject({
    method: "POST",
    url: `/api/personas/demo-creator/conversations/${created.id}/cards/answer`,
    payload: {
      answers: [{ cardId: "choice-q1", selectedIds: ["a"], selectedLabels: ["网文写作"] }],
    },
  });
  expect(badRes.statusCode).toBe(404);
});
