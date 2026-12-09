import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createContext, type AppContext } from "../src/context.js";

const dirs: string[] = [];
let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;

afterEach(async () => {
  await app?.close();
  ctx?.db.close();
  app = undefined;
  ctx = undefined;
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function setup(demo = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-pub-routes-"));
  dirs.push(dir);
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo,
    dataDir: dir,
    dbPath: path.join(dir, "test.db"),
    datax: { ...base.datax, apiKey: "" },
    agent: { ...base.agent, apiKey: "" },
  });
  app = await createApp(ctx);
  return { app, ctx, dir };
}

describe("publish routes & security baseline", () => {
  it("serves widget script (maitian-widget.js) and enforces widgetToken", async () => {
    const { app, ctx } = await setup(false);
    ctx.publishConfig.update({ web: { widgetToken: "tok-123" } });

    const bad = await app.inject({ url: "/api/publish/widget/code?t=wrong" });
    expect(bad.statusCode).toBe(401);

    const ok = await app.inject({ url: "/api/publish/widget/code?t=tok-123" });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("text/javascript");
    expect(ok.body).toContain("/api/publish/widget");
    expect(ok.body).not.toContain("/api/widget?");

    const imgMissing = await app.inject({
      url: "/api/publish/widget/img?t=tok-123&k=4x3",
    });
    expect(imgMissing.statusCode).toBe(404);
  });

  it("blocks real platform execution POST routes in demo mode", async () => {
    const { app } = await setup(true);
    const res = await app.inject({
      method: "POST",
      url: "/api/publish/doctor",
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it("enforces web.key authentication across API routes", async () => {
    const { app, ctx } = await setup(false);
    ctx.publishConfig.update({ web: { key: "top-secret" } });

    const unauth = await app.inject({ url: "/api/publish/settings" });
    expect(unauth.statusCode).toBe(401);

    const byHeader = await app.inject({
      url: "/api/publish/settings",
      headers: { "x-maitian-key": "top-secret" },
    });
    expect(byHeader.statusCode).toBe(200);

    const byCookie = await app.inject({
      url: "/api/publish/settings",
      headers: { cookie: "mt_key=top-secret" },
    });
    expect(byCookie.statusCode).toBe(200);

    // Health stays accessible
    const health = await app.inject({ url: "/api/health" });
    expect(health.statusCode).toBe(200);
  });

  it("handles schedules CRUD with optimistic lock and CSRF checks", async () => {
    const { app } = await setup(false);
    const initial = await app.inject({ url: "/api/publish/schedules" });
    expect(initial.statusCode).toBe(200);
    const cur = initial.json();
    expect(cur.daemon).toEqual({ mode: "interval", minutes: 60 });

    const crossSite = await app.inject({
      method: "POST",
      url: "/api/publish/schedules",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "cross-site",
      },
      payload: { schedules: cur },
    });
    expect(crossSite.statusCode).toBe(403);

    const saved = await app.inject({
      method: "POST",
      url: "/api/publish/schedules",
      payload: {
        schedules: {
          daemon: { mode: "daily", times: ["20:00", "08:00"] },
        },
        expectedSchedules: cur,
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().daemon.times).toEqual(["08:00", "20:00"]);

    const conflict = await app.inject({
      method: "POST",
      url: "/api/publish/schedules",
      payload: { schedules: cur, expectedSchedules: cur },
    });
    expect(conflict.statusCode).toBe(409);
  });

  it("supports archive notes editing, episode delete, and library episodeId back-link", async () => {
    const { app, ctx } = await setup(false);
    const persona = ctx.core.personas.list()[0]!;
    const lib = ctx.core.library.create({
      personaId: persona.id,
      kind: "topic",
      status: "saved",
      title: "新稿件",
      angle: "",
      body: "",
      notes: "",
      tags: [],
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/publish/episodes",
      payload: { id: "ep-link", name: "联动期", libraryItemId: lib.id },
    });
    expect(created.statusCode).toBe(201);
    expect(ctx.core.library.get(lib.id)?.episodeId).toBe("ep-link");

    const notesRes = await app.inject({
      url: "/api/publish/episodes/ep-link/archive-notes",
    });
    expect(notesRes.statusCode).toBe(200);
    expect(notesRes.headers["cache-control"]).toBe("no-store");
    const notes = notesRes.json();

    const sameSite = await app.inject({
      method: "POST",
      url: "/api/publish/episodes/ep-link/archive-notes",
      headers: { "sec-fetch-site": "same-site" },
      payload: { revision: notes.revision, changes: { notes: "x" } },
    });
    expect(sameSite.statusCode).toBe(403);

    const updated = await app.inject({
      method: "POST",
      url: "/api/publish/episodes/ep-link/archive-notes",
      payload: {
        revision: notes.revision,
        changes: { series: "系列A", episode: 2, notes: "备注" },
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().series).toBe("系列A");

    const del = await app.inject({
      method: "DELETE",
      url: "/api/publish/episodes/ep-link",
    });
    expect(del.statusCode).toBe(200);
    expect(ctx.publishRepo.getEpisode("ep-link")).toBeNull();
    expect(ctx.core.library.get(lib.id)?.episodeId).toBeNull();
  });

  it("allows renaming a library folder to a brand-new name", async () => {
    const { app, ctx } = await setup(false);
    const persona = ctx.core.personas.list()[0]!;
    const folder = ctx.core.library.createFolder(persona.id, "旧名字");
    const renamed = await app.inject({
      method: "PATCH",
      url: `/api/personas/${persona.id}/library-folders/${folder.id}`,
      payload: { name: "新名字" },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe("新名字");
  });

  it("runs library -> publish-package -> episode -> published status backflow -> delete", async () => {
    const { app, ctx, dir } = await setup(false);
    const rootPath = path.join(dir, "projects");
    fs.mkdirSync(rootPath, { recursive: true });
    ctx.publishConfig.update({ rootPath });

    const persona = ctx.core.personas.list()[0]!;
    const lib = ctx.core.library.create({
      personaId: persona.id,
      kind: "topic",
      status: "scripting",
      title: "AI 剪辑工作流拆解",
      angle: "三步把粗剪压缩到十分钟",
      body: "先做口播文稿剪辑，再自动打字幕，最后按平台导出封面。",
      notes: "补两张时间线截图",
      tags: ["AI剪辑", "效率"],
      targetPlatforms: ["bilibili", "xhs", "x"],
    });
    expect(lib.targetPlatforms).toEqual(["bilibili", "xhs", "x"]);

    const preview = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/library/${lib.id}/publish-package`,
      payload: { mode: "preview", episode: 12, schedule: "2026-12-12 18:00" },
    });
    expect(preview.statusCode).toBe(200);
    const previewBody = preview.json();
    expect(previewBody.rootPathConfigured).toBe(true);
    expect(previewBody.markdown).toContain("## 三、B站");
    expect(previewBody.markdown).toContain("## 四、小红书");
    expect(previewBody.markdown).toContain("## 八、X");

    const created = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/library/${lib.id}/publish-package`,
      payload: { mode: "create", episode: 12, schedule: "2026-12-12 18:00" },
    });
    expect(created.statusCode).toBe(201);
    const createdBody = created.json();
    expect(createdBody.existed).toBe(false);
    expect(createdBody.filesWritten).toBe(true);
    expect(fs.existsSync(path.join(createdBody.dir, "发布素材.md"))).toBe(true);
    expect(fs.existsSync(path.join(createdBody.dir, "publish.json"))).toBe(true);
    expect(createdBody.tasks).toHaveLength(3);
    expect(ctx.core.library.get(lib.id)?.episodeId).toBe(createdBody.episode.id);

    // Idempotent second create returns 200 with existing episode
    const second = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/library/${lib.id}/publish-package`,
      payload: { mode: "create", episode: 12 },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().existed).toBe(true);
    expect(second.json().episode.id).toBe(createdBody.episode.id);

    const status = await app.inject({
      url: `/api/personas/${persona.id}/library/${lib.id}/publish-status`,
    });
    expect(status.statusCode).toBe(200);
    expect(status.json().linked).toBe(true);

    // Publishing any task flips scripting -> used
    const mark = await app.inject({
      method: "PATCH",
      url: `/api/publish/episodes/${encodeURIComponent(createdBody.episode.id)}/tasks/bilibili`,
      payload: { state: "published", url: "https://bilibili.com/video/BV1test" },
    });
    expect(mark.statusCode).toBe(200);
    expect(ctx.core.library.get(lib.id)?.status).toBe("used");

    // Archived items are not overridden back to used
    ctx.core.library.update(lib.id, { status: "archived" });
    await app.inject({
      method: "PATCH",
      url: `/api/publish/episodes/${encodeURIComponent(createdBody.episode.id)}/tasks/xhs`,
      payload: { state: "published" },
    });
    expect(ctx.core.library.get(lib.id)?.status).toBe("archived");

    // Delete library item returns 204
    const delLib = await app.inject({
      method: "DELETE",
      url: `/api/personas/${persona.id}/library/${lib.id}`,
    });
    expect(delLib.statusCode).toBe(204);
    expect(ctx.core.library.get(lib.id)).toBeNull();
  });

  it("seeds full publish demo dataset with bi-directional link", async () => {
    const { app, ctx } = await setup(true);
    expect(ctx.publishRepo.episodes()).toHaveLength(6);
    const ep4 = ctx.publishRepo.getEpisode("demo-ep-4");
    expect(ep4?.libraryItemId).toBeTruthy();
    const linkedLib = ctx.core.library.get(ep4!.libraryItemId!);
    expect(linkedLib?.episodeId).toBe("demo-ep-4");

    const board = await app.inject({ url: "/api/publish/legacy/board" });
    expect(board.statusCode).toBe(200);
    expect(board.json().episodes).toHaveLength(6);
    expect(board.json().followers.length).toBeGreaterThan(0);

    const cover = await app.inject({
      url: "/api/publish/episodes/demo-ep-4/cover?k=4x3",
    });
    expect(cover.statusCode).toBe(200);
    expect(cover.headers["content-type"]).toContain("image/svg+xml");
  });

  it("supports HTTP Range 206 streaming on archived media and 404 on missing raw file", async () => {
    const { app, ctx, dir } = await setup(false);
    const mediaRel = path.join("media", "sample.bin");
    const mediaAbs = path.join(dir, mediaRel);
    fs.mkdirSync(path.dirname(mediaAbs), { recursive: true });
    fs.writeFileSync(mediaAbs, Buffer.from("0123456789abcdefghij"));

    const asset = ctx.core.repositories.archive.recordMedia({
      platform: "douyin",
      postId: "p-range",
      kind: "video",
      sourceUrl: "https://example.com/v.mp4",
      urlHash: "hash-range",
      path: mediaRel,
      mime: "video/mp4",
      bytes: 20,
      sha256: "abc",
    });

    const full = await app.inject({ url: `/api/archive/media/${asset.id}/file` });
    expect(full.statusCode).toBe(200);
    expect(full.headers["accept-ranges"]).toBe("bytes");
    expect(full.body).toBe("0123456789abcdefghij");

    const partial = await app.inject({
      url: `/api/archive/media/${asset.id}/file`,
      headers: { range: "bytes=4-9" },
    });
    expect(partial.statusCode).toBe(206);
    expect(partial.headers["content-range"]).toBe("bytes 4-9/20");
    expect(partial.headers["content-length"]).toBe("6");
    expect(partial.body).toBe("456789");

    const suffix = await app.inject({
      url: `/api/archive/media/${asset.id}/file`,
      headers: { range: "bytes=-4" },
    });
    expect(suffix.statusCode).toBe(206);
    expect(suffix.headers["content-range"]).toBe("bytes 16-19/20");
    expect(suffix.body).toBe("ghij");

    const badRange = await app.inject({
      url: `/api/archive/media/${asset.id}/file`,
      headers: { range: "bytes=50-60" },
    });
    expect(badRange.statusCode).toBe(416);

    // Missing raw call file returns 404 instead of 500
    const callId = ctx.core.repositories.archive.startCall({
      capability: "douyin.videos.get",
      method: "GET",
      path: "/test",
      params: {},
    });
    ctx.core.repositories.archive.finishCall(callId, {
      status: "ok",
      responsePath: "raw/missing.json",
    });
    const rawMissing = await app.inject({
      url: `/api/archive/calls/${callId}/raw`,
    });
    expect(rawMissing.statusCode).toBe(404);
  });

  it("deletes attachments and cleans up orphaned attachment files", async () => {
    const { app, ctx } = await setup(false);
    const persona = ctx.core.personas.list()[0]!;
    const convRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations`,
      payload: { title: "测试对话" },
    });
    expect(convRes.statusCode).toBe(201);
    const convId = convRes.json().id as string;

    const png1 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const png2 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const png3 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8AARAwM/wEAALgBAQ37n2YAAAAASUVORK5CYII=";

    const u1 = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${convId}/attachments`,
      payload: { dataUrl: png1, name: "kept.png" },
    });
    const u2 = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${convId}/attachments`,
      payload: { dataUrl: png2, name: "orphan.png" },
    });
    const u3 = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/conversations/${convId}/attachments`,
      payload: { dataUrl: png3, name: "manual-delete.png" },
    });
    const kept = u1.json();
    const orphan = u2.json();
    const manual = u3.json();

    const orphanPath = ctx.core.attachments!.get(orphan.id)!.path;
    const manualPath = ctx.core.attachments!.get(manual.id)!.path;
    expect(fs.existsSync(orphanPath)).toBe(true);
    expect(fs.existsSync(manualPath)).toBe(true);

    // Reference only `kept` in conversation messages
    const savedConv = await app.inject({
      method: "PATCH",
      url: `/api/personas/${persona.id}/conversations/${convId}`,
      payload: {
        revision: 0,
        messages: [
          {
            id: "m1",
            role: "user",
            content: "看图",
            images: [kept.url],
            createdAt: new Date().toISOString(),
          },
        ],
      },
    });
    expect(savedConv.statusCode).toBe(200);

    // Delete manual attachment explicitly
    const del = await app.inject({
      method: "DELETE",
      url: `/api/personas/${persona.id}/attachments/${manual.id}`,
    });
    expect(del.statusCode).toBe(200);
    expect(fs.existsSync(manualPath)).toBe(false);

    // Cleanup removes orphan while preserving kept
    const cleanup = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/attachments/cleanup`,
    });
    expect(cleanup.statusCode).toBe(200);
    expect(cleanup.json().removed).toBe(1);
    expect(cleanup.json().usage.count).toBe(1);
    expect(fs.existsSync(orphanPath)).toBe(false);
    expect(ctx.core.attachments!.get(kept.id)).not.toBeNull();
  });

  it("supports standalone publish package creation, offline validation, and removes convert/sales routes", async () => {
    const { app, ctx } = await setup(false);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-pkg-root-"));
    try {
      ctx.publishConfig.update({ rootPath: root });

      // Removed routes return 404
      expect((await app.inject({ url: "/api/publish/legacy/convert" })).statusCode).toBe(404);
      expect((await app.inject({ url: "/api/publish/sales" })).statusCode).toBe(404);
      expect((await app.inject({ method: "POST", url: "/api/publish/sales/sync" })).statusCode).toBe(404);
      expect((await app.inject({ method: "POST", url: "/api/publish/site/sync" })).statusCode).toBe(404);

      // Preview standalone package
      const preview = await app.inject({
        method: "POST",
        url: "/api/publish/packages",
        payload: {
          mode: "preview",
          episode: 12,
          title: "AI 自动发布实测",
          body: "三步把内容库稿件生成多平台发布工程。",
          tags: ["AI", "效率"],
          platforms: ["bilibili", "xhs"],
          schedule: "2026-12-20 19:00",
        },
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.json().rootPathExists).toBe(true);
      expect(preview.json().markdown).toContain("## 三、B站");

      // Create standalone package and write files
      const created = await app.inject({
        method: "POST",
        url: "/api/publish/packages",
        payload: {
          mode: "create",
          episode: 12,
          title: "AI 自动发布实测",
          body: "三步把内容库稿件生成多平台发布工程。",
          tags: ["AI", "效率"],
          platforms: ["bilibili", "xhs"],
          schedule: "2026-12-20 19:00",
        },
      });
      expect(created.statusCode).toBe(201);
      const body = created.json();
      expect(body.filesWritten).toBe(true);
      expect(fs.existsSync(path.join(body.dir, "publish.json"))).toBe(true);
      expect(fs.existsSync(path.join(body.dir, "发布素材.md"))).toBe(true);

      // Offline validation succeeds with missing media warnings
      const validated = await app.inject({
        method: "POST",
        url: `/api/publish/episodes/${encodeURIComponent(body.episode.id)}/validate`,
      });
      expect(validated.statusCode).toBe(200);
      expect(validated.json().ok).toBe(true);
      expect(validated.json().warnings.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
