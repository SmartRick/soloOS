import { afterEach, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConversationRepository } from "@maitian/db";
import { createContext, type AppContext } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import { HttpError } from "../src/http.js";
import { registerAttachmentRoutes } from "../src/routes/attachments.js";
import { registerConversationRoutes } from "../src/routes/conversations.js";

let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;
let dir: string | undefined;

afterEach(async () => {
  await app?.close();
  ctx?.db.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  app = undefined;
  ctx = undefined;
  dir = undefined;
});

it("stores chat images on disk and keeps only URLs in conversations", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-attachments-"));
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo: true,
    dataDir: dir,
    dbPath: path.join(dir, "demo.db"),
  });
  app = Fastify({ logger: false, bodyLimit: 4 * 1024 * 1024 });
  app.setErrorHandler((error, _request, reply) =>
    reply
      .code(error instanceof HttpError ? error.statusCode : 400)
      .send({ message: (error as Error).message }),
  );
  registerAttachmentRoutes(app, ctx);
  registerConversationRoutes(app, ctx);
  const conversation = new ConversationRepository(ctx.db).create("demo-creator");
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zb9sAAAAASUVORK5CYII=";
  const uploaded = await app.inject({
    method: "POST",
    url:
      "/api/personas/demo-creator/conversations/" +
      conversation.id +
      "/attachments",
    payload: { dataUrl: png, name: "pixel.png" },
  });
  expect(uploaded.statusCode).toBe(201);
  const attachment = uploaded.json();
  expect(attachment.url).toContain("/api/personas/demo-creator/attachments/");
  expect(attachment.bytes).toBeGreaterThan(0);
  expect(fs.existsSync(attachment.path ?? "")).toBe(false); // path is server-only and omitted from the API
  const stored = ctx.core.attachments?.get(attachment.id);
  expect(stored && fs.existsSync(stored.path)).toBe(true);

  const file = await app.inject({
    url: attachment.url,
  });
  expect(file.statusCode).toBe(200);
  expect(file.headers["content-type"]).toBe("image/png");

  const usage = await app.inject({
    url: "/api/personas/demo-creator/attachments/usage",
  });
  expect(usage.json().count).toBe(1);

  const save = await app.inject({
    method: "PATCH",
    url: "/api/personas/demo-creator/conversations/" + conversation.id,
    payload: {
      revision: 0,
      messages: [
        {
          id: "user-1",
          role: "user",
          content: "看图",
          images: [attachment.url],
          createdAt: new Date().toISOString(),
        },
      ],
    },
  });
  expect(save.statusCode).toBe(200);
  const saved = new ConversationRepository(ctx.db).get(conversation.id)!;
  expect(saved.messages[0]?.images).toEqual([attachment.url]);
  expect(saved.messages[0]?.images?.[0]).not.toContain("base64");
  const resolved = await ctx.core.attachments?.resolveImage(attachment.url);
  expect(resolved?.mimeType).toBe("image/png");
  expect(resolved?.data.length).toBeGreaterThan(10);
});
