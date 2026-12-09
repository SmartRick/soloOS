import { afterEach, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConversationRepository } from "@maitian/db";
import { libraryItemInputSchema, personaInputSchema } from "@maitian/shared";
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

it("uploads library markdown images, deduplicates them, and protects referenced images from orphan cleanup", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-lib-attachments-"));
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

  const pngA =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zb9sAAAAASUVORK5CYII=";
  const pngB =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  const bad = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/library/attachments",
    payload: { dataUrl: "data:text/plain;base64,aGVsbG8=", name: "note.txt" },
  });
  expect(bad.statusCode).toBe(400);

  const upA = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/library/attachments",
    payload: { dataUrl: pngA, name: "idea-a.png" },
  });
  expect(upA.statusCode).toBe(201);
  const attA = upA.json();
  expect(attA.conversationId).toBe("library");
  expect(attA.path).toBeUndefined();
  expect(attA.url).toBe(
    `/api/personas/demo-creator/attachments/${attA.id}/file`,
  );

  // Deduplicates identical image within the same persona's library scope
  const upADup = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/library/attachments",
    payload: { dataUrl: pngA, name: "idea-a-copy.png" },
  });
  expect(upADup.statusCode).toBe(201);
  expect(upADup.json().id).toBe(attA.id);

  // Isolates identical image uploads across different personas
  const other = ctx.core.personas.create(
    personaInputSchema.parse({
      id: "other-creator",
      name: "第二个画像",
    }),
  );
  const upOther = await app.inject({
    method: "POST",
    url: `/api/personas/${other.id}/library/attachments`,
    payload: { dataUrl: pngA, name: "other-a.png" },
  });
  expect(upOther.statusCode).toBe(201);
  expect(upOther.json().id).not.toBe(attA.id);
  expect(upOther.json().personaId).toBe(other.id);
  expect(upOther.json().url).toContain(
    `/api/personas/${encodeURIComponent(other.id)}/attachments/`,
  );

  // Unreferenced second image
  const upB = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/library/attachments",
    payload: { dataUrl: pngB, name: "orphan-b.png" },
  });
  expect(upB.statusCode).toBe(201);
  const attB = upB.json();

  // Reference image A in a library item markdown body
  const created = ctx.core.library.create(
    libraryItemInputSchema.parse({
      personaId: "demo-creator",
      title: "带图灵感",
      body: `## 想法\n\n![示意图](${attA.url})`,
    }),
  );

  // Cleanup removes orphan B, keeps referenced A
  const cleanup1 = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/attachments/cleanup",
  });
  expect(cleanup1.statusCode).toBe(200);
  expect(cleanup1.json().removed).toBe(1);
  expect(ctx.core.attachments?.get(attA.id)).not.toBeNull();
  expect(ctx.core.attachments?.get(attB.id)).toBeNull();

  // Serving image A still works
  const served = await app.inject({ url: attA.url });
  expect(served.statusCode).toBe(200);
  expect(served.headers["content-type"]).toBe("image/png");

  // Editing item to remove image A still keeps it because version history references it
  ctx.core.library.update(created.id, { body: "纯文字版本" }, { source: "user" });
  const cleanup2 = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/attachments/cleanup",
  });
  expect(cleanup2.statusCode).toBe(200);
  expect(cleanup2.json().removed).toBe(0);
  expect(ctx.core.attachments?.get(attA.id)).not.toBeNull();

  // Deleting the library item (cascading versions) allows cleanup to reclaim image A
  ctx.core.library.delete(created.id);
  const cleanup3 = await app.inject({
    method: "POST",
    url: "/api/personas/demo-creator/attachments/cleanup",
  });
  expect(cleanup3.statusCode).toBe(200);
  expect(cleanup3.json().removed).toBe(1);
  expect(ctx.core.attachments?.get(attA.id)).toBeNull();
});
