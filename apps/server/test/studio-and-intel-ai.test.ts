import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { resolveAgentModel } from "@maitian/agent";
import { autoMatchAccountVideoLinks } from "@maitian/publish";
import { libraryItemInputSchema, personaInputSchema } from "@maitian/shared";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { extractJsonObject } from "../src/content-ai.js";
import { createContext, type AppContext } from "../src/context.js";

const tempDirs: string[] = [];
let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;

async function boot(demo = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-studio-ai-"));
  tempDirs.push(dir);
  const videosDir = path.join(dir, "videos");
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
  if (!demo) {
    ctx.publishConfig.update({ rootPath: videosDir });
  }
  app = await createApp(ctx);
  return { app, ctx, dir, videosDir };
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

describe("creator upload studio APIs & multimodal intel analysis / rewrite", () => {
  it("extracts JSON safely from fenced or raw model output", () => {
    expect(extractJsonObject('```json\n{"title":"ok","tags":["a"]}\n```')).toEqual({
      title: "ok",
      tags: ["a"],
    });
    expect(extractJsonObject('说明文字 {"summary":"核心"} 结束')).toEqual({
      summary: "核心",
    });
    expect(extractJsonObject("not json")).toBeNull();
  });

  it("auto-creates local files on minimal package creation, supports copy editing, readiness checklist, and video Range streaming", async () => {
    const { app, videosDir } = await boot(false);

    // Minimal creation: no episode, series, dirName, or writeFiles needed
    const createRes = await app.inject({
      method: "POST",
      url: "/api/publish/packages",
      payload: {
        mode: "create",
        title: "极简新建测试视频",
        body: "这是统一简介正文。",
        tags: ["效率", "AI"],
        platforms: ["bilibili", "xhs"],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      filesWritten: boolean;
      dir: string;
      episode: { id: string; dir: string };
    }>();
    expect(created.filesWritten).toBe(true);
    expect(created.dir.startsWith(videosDir)).toBe(true);
    expect(fs.existsSync(path.join(created.dir, "publish.json"))).toBe(true);

    // Initial readiness lacks video
    const r1 = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/readiness`,
    });
    expect(r1.statusCode).toBe(200);
    const ready1 = r1.json<{ ready: boolean; hasVideo: boolean; items: Array<{ id: string; level: string }> }>();
    expect(ready1.ready).toBe(false);
    expect(ready1.hasVideo).toBe(false);
    expect(ready1.items.find((i) => i.id === "video")?.level).toBe("error");

    // Edit platform copy with over-limit Xiaohongshu title & enable Douyin
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/publish/episodes/${created.episode.id}/copy`,
      payload: {
        name: "更新后的作品标题",
        platforms: {
          xhs: { title: "这是一个故意超过二十个字限制的小红书测试标题哦哦", body: "小红书正文", tags: ["测试"] },
          douyin: { title: "抖音短标题", body: "抖音正文", skip: false },
          bilibili: { skip: true },
        },
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = patchRes.json<{
      episode: { name: string; tasks: Array<{ platform: string; state: string; copy?: { title: string } }> };
      readiness: { items: Array<{ id: string; level: string }> };
    }>();
    expect(patched.episode.name).toBe("更新后的作品标题");
    expect(patched.episode.tasks.find((t) => t.platform === "bilibili")?.state).toBe("skipped");
    expect(patched.episode.tasks.find((t) => t.platform === "douyin")?.state).toBe("planned");
    expect(patched.readiness.items.find((i) => i.id === "copy-title-xhs")?.level).toBe("error");

    // Simulate a video file in the episode dir and verify Range streaming & traversal block
    fs.writeFileSync(path.join(created.dir, "成片.mp4"), Buffer.from("0123456789abcdef"));

    const rangeRes = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/media/file?rel=${encodeURIComponent("成片.mp4")}`,
      headers: { range: "bytes=2-5" },
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers["content-range"]).toBe("bytes 2-5/16");
    expect(rangeRes.body).toBe("2345");

    const badRes = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/media/file?rel=${encodeURIComponent("../secret.txt")}`,
    });
    expect(badRes.statusCode).toBe(400);
  });

  it("parses image & video recommendations in batch and supports multi-turn AI rewrite & refine with persistence", async () => {
    const { app, ctx } = await boot(true);
    const persona = ctx.core.personas.list()[0]!;

    // Clear one existing demo analysis first to verify incremental analyze, then verify force: true parses all
    ctx.db.prepare("DELETE FROM content_analysis").run();

    // Batch analyze all today's recommendations in demo mode
    const batchRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/recommendations/analyze-batch`,
      payload: {},
    });
    expect(batchRes.statusCode).toBe(200);
    const batch = batchRes.json<{ total: number; completedNow: number; skipped: number }>();
    expect(batch.total).toBeGreaterThan(0);
    expect(batch.completedNow).toBe(batch.total);

    // Calling again without force skips already analyzed items
    const skipRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/recommendations/analyze-batch`,
      payload: {},
    });
    expect(skipRes.statusCode).toBe(200);
    expect(skipRes.json<{ completedNow: number; skipped: number }>()).toMatchObject({
      completedNow: 0,
      skipped: batch.total,
    });

    const recRes = await app.inject({
      method: "GET",
      url: `/api/personas/${persona.id}/recommendations`,
    });
    expect(recRes.statusCode).toBe(200);
    const recs = recRes.json<{
      items: Array<{
        platform: string;
        postId: string;
        analysisStatus?: string;
        post: { type: string; title: string } | null;
      }>;
    }>();
    expect(recs.items.every((r) => r.analysisStatus === "done")).toBe(true);

    const target = recs.items.find((r) => r.post?.type === "image") ?? recs.items[0]!;

    // Generate v1 rewrite
    const rw1Res = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/content/${target.platform}/${target.postId}/rewrite`,
      payload: {
        mode: "generate",
        style: "xhs",
        targetPlatform: "xiaohongshu",
        instruction: "语气像真实朋友分享",
      },
    });
    expect(rw1Res.statusCode).toBe(200);
    const rw1 = rw1Res.json<{
      draft: { version: number; title: string; body: string; tags: string[] };
      rewrites: Array<{ version: number }>;
    }>();
    expect(rw1.draft.version).toBe(1);
    expect(rw1.rewrites).toHaveLength(1);

    // Refine into v2
    const rw2Res = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/content/${target.platform}/${target.postId}/rewrite`,
      payload: {
        mode: "refine",
        style: "xhs",
        targetPlatform: "xiaohongshu",
        instruction: "开头换一个真实踩坑故事",
        currentDraft: {
          title: rw1.draft.title,
          body: rw1.draft.body,
          tags: rw1.draft.tags,
        },
      },
    });
    expect(rw2Res.statusCode).toBe(200);
    const rw2 = rw2Res.json<{
      draft: { version: number; hook: string };
      rewrites: Array<{ version: number }>;
    }>();
    expect(rw2.draft.version).toBe(2);
    expect(rw2.rewrites).toHaveLength(2);

    // Re-analyze preserves existing rewrite versions
    const reanalyzeRes = await app.inject({
      method: "POST",
      url: `/api/personas/${persona.id}/content/${target.platform}/${target.postId}/analyze`,
    });
    expect(reanalyzeRes.statusCode).toBe(200);
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/personas/${persona.id}/content/${target.platform}/${target.postId}`,
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json<{ rewrites: unknown[] }>().rewrites).toHaveLength(2);
  });

  it("analyzes image posts with multimodal model using local archived image files", async () => {
    const { app, ctx, dir } = await boot(false);
    const persona = ctx.core.personas.create(
      personaInputSchema.parse({
        name: "视觉测试画像",
        vertical: "效率工具",
      }),
    );

    // Create a 1x1 PNG inside dataDir/media archive
    const relPath = "media/sample-slide.png";
    const fullPath = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
    fs.writeFileSync(fullPath, Buffer.from(pngBase64, "base64"));
    const asset = ctx.core.repositories.archive.recordMedia({
      platform: "xiaohongshu",
      postId: "note-img-1",
      kind: "image",
      sourceUrl: "https://example.com/slide.png",
      urlHash: "hash-slide-1",
      path: relPath,
      mime: "image/png",
      bytes: fs.statSync(fullPath).size,
      sha256: "deadbeef",
    });

    ctx.core.posts.upsert(
      {
        platform: "xiaohongshu",
        postId: "note-img-1",
        authorId: "search:tester",
        authorName: "测试作者",
        ownerType: "benchmark",
        type: "image",
        title: "3 张图讲透效率工作流",
        text: "分享我的桌面工作流。",
        url: "https://www.xiaohongshu.com/explore/note-img-1",
        coverUrl: `/api/archive/media/${asset.id}/file`,
        duration: null,
        publishedAt: new Date().toISOString(),
        hashtags: ["效率"],
        metrics: { views: null, likes: 320, comments: 18, favorites: 210, shares: 44 },
      },
      { _maitianDiscovery: { source: "search", personaIds: [persona.id] } },
    );
    ctx.core.recommendations.replaceForDay(persona.id, "2026-12-06", [
      {
        platform: "xiaohongshu",
        postId: "note-img-1",
        score: 88,
        reasons: [],
      },
    ]);

    vi.spyOn(ctx.agent, "configured", "get").mockReturnValue(true);
    const completeSpy = vi.spyOn(ctx.agent, "completePrompt").mockResolvedValue({
      model: "google/gemini-2.5-flash",
      usedImages: 1,
      text: JSON.stringify({
        summary: "高对比清单式图文，收藏转化强",
        hook: { type: "数字承诺", firstLine: "3 张图讲透效率工作流", why: "数字降低阅读预期成本" },
        ocrText: "第1页：3步清空收件箱",
        visualNotes: ["白底黑字+蓝色高亮，视觉层级清晰"],
        whyItWorks: ["一页一个重点"],
        structure: [{ part: "hook", range: "首图", summary: "给出3步结果承诺" }],
        takeaways: ["保持单页不超过30字"],
        reusableAngles: ["改写成5分钟晨间复盘版"],
      }),
    });

    const { analyzePostSmart } = await import("../src/content-ai.js");
    const post = ctx.core.posts.get("xiaohongshu", "note-img-1")!;
    const out = await analyzePostSmart(ctx, persona.id, post);
    expect(out.pending).toBe(false);
    expect(completeSpy).toHaveBeenCalledOnce();
    expect(completeSpy.mock.calls[0]![0].images).toHaveLength(1);
    expect(completeSpy.mock.calls[0]![0].images?.[0]?.mimeType).toBe("image/png");
    if (!out.pending) {
      expect(out.analysis.model).toBe("google/gemini-2.5-flash");
      expect(out.analysis.analysis.analysisMode).toBe("multimodal_image");
      expect(out.analysis.analysis.ocrText).toBe("第1页：3步清空收件箱");
      expect(out.analysis.analysis.visualNotes).toEqual(["白底黑字+蓝色高亮，视觉层级清晰"]);
    }

    // Detail endpoint exposes galleryUrls cleanly
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/personas/${persona.id}/content/xiaohongshu/note-img-1`,
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json<{ galleryUrls: string[] }>().galleryUrls).toContain(
      `/api/archive/media/${asset.id}/file`,
    );
  });

  it("links local video & cover with zero-copy hardlink and reference fallback without ever deleting source files", async () => {
    const { app, dir } = await boot(false);
    const createRes = await app.inject({
      method: "POST",
      url: "/api/publish/packages",
      payload: {
        mode: "create",
        title: "零拷贝秒连测试",
        platforms: ["bilibili", "douyin"],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      dir: string;
      episode: { id: string };
    }>();

    // Create external source video & cover in a sibling folder (same drive -> hardlink)
    const externalDir = path.join(dir, "exports");
    fs.mkdirSync(externalDir, { recursive: true });
    const srcVideo = path.join(externalDir, "my-4k-master.mp4");
    const srcPayload = Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWX");
    fs.writeFileSync(srcVideo, srcPayload);

    const linkRes = await app.inject({
      method: "POST",
      url: `/api/publish/episodes/${created.episode.id}/media/link`,
      payload: {
        path: srcVideo,
        kind: "video",
        slot: "main",
      },
    });
    expect(linkRes.statusCode).toBe(201);
    const linked = linkRes.json<{
      linked: string;
      mode: string;
      sourcePath: string;
      items: Array<{ name: string; rel: string; mode: string; sourcePath?: string }>;
    }>();
    expect(linked.linked).toBe("成片.mp4");
    expect(linked.mode).toBe("hardlink");
    expect(linked.sourcePath).toBe(path.resolve(srcVideo));
    expect(linked.items[0]).toMatchObject({
      name: "my-4k-master.mp4",
      rel: "成片.mp4",
      mode: "hardlink",
    });

    // Verify same inode (true zero-copy NTFS/POSIX hardlink!)
    const srcStat = fs.statSync(srcVideo, { bigint: true });
    const destStat = fs.statSync(path.join(created.dir, "成片.mp4"), { bigint: true });
    expect(destStat.ino).toBe(srcStat.ino);

    // Streams via Range 206
    const streamRes = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/media/file?rel=${encodeURIComponent("成片.mp4")}`,
      headers: { range: "bytes=4-9" },
    });
    expect(streamRes.statusCode).toBe(206);
    expect(streamRes.body).toBe("EFGHIJ");

    // Removing link from episode MUST NOT delete the original source file
    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/publish/episodes/${created.episode.id}/media?rel=${encodeURIComponent("成片.mp4")}`,
    });
    expect(delRes.statusCode).toBe(200);
    expect(fs.existsSync(path.join(created.dir, "成片.mp4"))).toBe(false);
    expect(fs.existsSync(srcVideo)).toBe(true);
    expect(fs.readFileSync(srcVideo).equals(srcPayload)).toBe(true);

    // Simulate cross-drive reference fallback (.maitian-media-refs.json) and verify streaming + cover + safe delete
    const refCover = path.join(externalDir, "poster-4x3.png");
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
      "base64",
    );
    fs.writeFileSync(refCover, pngBytes);
    fs.writeFileSync(
      path.join(created.dir, ".maitian-media-refs.json"),
      JSON.stringify({
        "成片.mp4": { path: srcVideo, mode: "reference", linkedAt: new Date().toISOString() },
        "封面/cover-4x3.png": { path: refCover, mode: "reference", linkedAt: new Date().toISOString() },
      }),
      "utf8",
    );
    const projPath = path.join(created.dir, "publish.json");
    const proj = JSON.parse(fs.readFileSync(projPath, "utf8")) as Record<string, unknown>;
    proj.covers = { "4x3": refCover };
    fs.writeFileSync(projPath, JSON.stringify(proj), "utf8");

    const mediaListRes = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/media`,
    });
    expect(mediaListRes.statusCode).toBe(200);
    expect(mediaListRes.json<{ items: Array<{ rel: string; mode: string }> }>().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rel: "成片.mp4", mode: "reference" }),
        expect.objectContaining({ rel: "封面/cover-4x3.png", mode: "reference" }),
      ]),
    );

    const refStream = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/media/file?rel=${encodeURIComponent("成片.mp4")}`,
    });
    expect(refStream.statusCode).toBe(200);
    expect(refStream.body).toBe(srcPayload.toString());

    const coverRes = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/cover?k=4x3`,
    });
    expect(coverRes.statusCode).toBe(200);
    expect(coverRes.rawPayload.equals(pngBytes)).toBe(true);

    // Reject unreferenced external cover path even if injected into publish.json
    const secretFile = path.join(externalDir, "secret.png");
    fs.writeFileSync(secretFile, pngBytes);
    proj.covers = { "4x3": secretFile };
    fs.writeFileSync(projPath, JSON.stringify(proj), "utf8");
    const deniedCover = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${created.episode.id}/cover?k=4x3`,
    });
    expect(deniedCover.statusCode).toBe(404);

    // Reject non-loopback client attempting local file linking (401 auth gate or 403 loopback guard)
    const remoteRes = await app.inject({
      method: "POST",
      url: `/api/publish/episodes/${created.episode.id}/media/link`,
      remoteAddress: "192.168.1.99",
      payload: { path: srcVideo, kind: "video" },
    });
    expect([401, 403]).toContain(remoteRes.statusCode);

    // Deleting reference entry leaves original file untouched
    const delRefRes = await app.inject({
      method: "DELETE",
      url: `/api/publish/episodes/${created.episode.id}/media?rel=${encodeURIComponent("成片.mp4")}`,
    });
    expect(delRefRes.statusCode).toBe(200);
    expect(fs.existsSync(srcVideo)).toBe(true);
  });

  it("supports suffix byte ranges, relative ep.dir, auto-numbered empty title, and per-platform cover overrides", async () => {
    const { app, ctx, dir, videosDir } = await boot(false);

    // 1. Empty title auto-generates YYYY-MM-DD #01, #02
    const c1 = await app.inject({
      method: "POST",
      url: "/api/publish/packages",
      payload: { mode: "create", platforms: ["bilibili", "xhs"] },
    });
    expect(c1.statusCode).toBe(201);
    const ep1 = c1.json<{ dir: string; episode: { id: string; name: string } }>();
    expect(ep1.episode.name).toMatch(/^\d{4}-\d{2}-\d{2} #01$/);
    expect(ep1.episode.id).toMatch(/^\d{4}-\d{2}-\d{2}-01$/);

    const c2 = await app.inject({
      method: "POST",
      url: "/api/publish/packages",
      payload: { mode: "create", title: "   ", platforms: ["douyin"] },
    });
    expect(c2.statusCode).toBe(201);
    expect(c2.json<{ episode: { name: string } }>().episode.name).toMatch(
      /^\d{4}-\d{2}-\d{2} #02$/,
    );

    // 2. Suffix Range bytes=-6 returns last 6 bytes even when ep.dir is stored relative to rootPath
    const relFolder = path.relative(videosDir, ep1.dir);
    ctx.publishRepo.upsertEpisode({
      id: ep1.episode.id,
      episode: null,
      name: ep1.episode.name,
      dir: relFolder,
      schedule: null,
    });
    fs.writeFileSync(path.join(ep1.dir, "成片.mp4"), Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWX"));
    const suffixRes = await app.inject({
      method: "GET",
      url: `/api/publish/episodes/${encodeURIComponent(ep1.episode.id)}/media/file?rel=${encodeURIComponent("成片.mp4")}`,
      headers: { range: "bytes=-6" },
    });
    expect(suffixRes.statusCode).toBe(206);
    expect(suffixRes.headers["content-range"]).toBe("bytes 18-23/24");
    expect(suffixRes.body).toBe("STUVWX");

    // 3. Per-platform independent cover override coexists with common cover
    const extDir = path.join(dir, "covers");
    fs.mkdirSync(extDir, { recursive: true });
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
      "base64",
    );
    const commonPng = path.join(extDir, "common.png");
    const biliPng = path.join(extDir, "bili-special.png");
    fs.writeFileSync(commonPng, pngBytes);
    fs.writeFileSync(biliPng, pngBytes);

    const commonLink = await app.inject({
      method: "POST",
      url: `/api/publish/episodes/${encodeURIComponent(ep1.episode.id)}/media/link`,
      payload: { path: commonPng, kind: "cover", slot: "4x3" },
    });
    expect(commonLink.statusCode).toBe(201);

    const biliLink = await app.inject({
      method: "POST",
      url: `/api/publish/episodes/${encodeURIComponent(ep1.episode.id)}/media/link`,
      payload: { path: biliPng, kind: "cover", slot: "4x3", platform: "bilibili" },
    });
    expect(biliLink.statusCode).toBe(201);
    expect(biliLink.json<{ linked: string; items: Array<{ rel: string; platform?: string; slot: string }> }>()).toMatchObject({
      linked: "封面/platform-bilibili-4x3.png",
    });
    const listItems = biliLink.json<{ items: Array<{ rel: string; platform?: string; slot: string }> }>().items;
    expect(listItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rel: "封面/cover-4x3.png", slot: "4x3" }),
        expect.objectContaining({ rel: "封面/platform-bilibili-4x3.png", slot: "4x3", platform: "bilibili" }),
      ]),
    );
    const proj = JSON.parse(fs.readFileSync(path.join(ep1.dir, "publish.json"), "utf8")) as {
      covers: Record<string, string>;
      platforms: Record<string, { coverOverrides?: Record<string, string> }>;
    };
    expect(proj.covers["4x3"]).toBe("封面/cover-4x3.png");
    expect(proj.covers["bilibili:4x3"]).toBe("封面/platform-bilibili-4x3.png");
    expect(proj.platforms.bilibili?.coverOverrides?.["4x3"]).toBe("封面/platform-bilibili-4x3.png");

    // Removing bilibili override restores inheritance without touching common cover or source files
    const delOv = await app.inject({
      method: "DELETE",
      url: `/api/publish/episodes/${encodeURIComponent(ep1.episode.id)}/media?rel=${encodeURIComponent("封面/platform-bilibili-4x3.png")}`,
    });
    expect(delOv.statusCode).toBe(200);
    expect(fs.existsSync(path.join(ep1.dir, "封面/cover-4x3.png"))).toBe(true);
    expect(fs.existsSync(biliPng)).toBe(true);
  });

  it("generates 6 distinct AI candidate titles + body + tags in demo mode and multimodal real mode", async () => {
    const demoBoot = await boot(true);
    const ep = demoBoot.ctx.publishRepo.episodes()[0]!;
    const r1 = await demoBoot.app.inject({
      method: "POST",
      url: `/api/publish/episodes/${encodeURIComponent(ep.id)}/ai-copy`,
      payload: { platform: "common", topic: "AI 剪辑提效", style: "balanced", count: 6 },
    });
    expect(r1.statusCode).toBe(200);
    const d1 = r1.json<{ titles: Array<{ text: string; angle: string }>; body: string; tags: string[] }>();
    expect(d1.titles).toHaveLength(6);
    expect(new Set(d1.titles.map((t) => t.text)).size).toBe(6);
    expect(d1.body.length).toBeGreaterThan(20);
    expect(d1.tags.length).toBeGreaterThan(0);

    // Regenerate with excludeTitles returns fresh round
    const r2 = await demoBoot.app.inject({
      method: "POST",
      url: `/api/publish/episodes/${encodeURIComponent(ep.id)}/ai-copy`,
      payload: {
        platform: "xhs",
        topic: "AI 剪辑提效",
        excludeTitles: d1.titles.map((t) => t.text),
      },
    });
    expect(r2.statusCode).toBe(200);
    const d2 = r2.json<{ titles: Array<{ text: string }> }>();
    expect(d2.titles).toHaveLength(6);
    expect(d2.titles.every((t) => Array.from(t.text).length <= 20)).toBe(true);
    expect(d2.titles[0]!.text).not.toBe(d1.titles[0]!.text);

    // Real mode enforces xhs 20-char limit & attaches cover image
    await demoBoot.app.close();
    demoBoot.ctx.db.close();
    const realBoot = await boot(false);
    const cRes = await realBoot.app.inject({
      method: "POST",
      url: "/api/publish/packages",
      payload: { mode: "create", title: "测试AI帮写", platforms: ["xhs"] },
    });
    const created = cRes.json<{ dir: string; episode: { id: string } }>();
    const coverDir = path.join(created.dir, "封面");
    fs.mkdirSync(coverDir, { recursive: true });
    fs.writeFileSync(
      path.join(coverDir, "cover-3x4.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    vi.spyOn(realBoot.ctx.agent, "configured", "get").mockReturnValue(true);
    const spy = vi.spyOn(realBoot.ctx.agent, "completePrompt").mockResolvedValue({
      model: "deepseek-chat",
      usedImages: 1,
      text: JSON.stringify({
        titles: [
          { text: "1个超长的故意超过二十个字符上限的测试标题呀呀呀", angle: "痛点直击", reason: "理由1" },
          { text: "标题二", angle: "数字承诺", reason: "理由2" },
          { text: "标题三", angle: "反常识", reason: "理由3" },
          { text: "标题四", angle: "结果展示", reason: "理由4" },
          { text: "标题五", angle: "故事钩子", reason: "理由5" },
          { text: "标题六", angle: "对比测评", reason: "理由6" },
        ],
        body: "这是 AI 生成的小红书正文。",
        tags: ["#效率", "AI工具"],
      }),
    });
    const aiRes = await realBoot.app.inject({
      method: "POST",
      url: `/api/publish/episodes/${encodeURIComponent(created.episode.id)}/ai-copy`,
      payload: { platform: "xhs", topic: "桌面工作流" },
    });
    expect(aiRes.statusCode).toBe(200);
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0]![0].images).toHaveLength(1);
    const out = aiRes.json<{ usedCover: boolean; titles: Array<{ text: string }>; tags: string[] }>();
    expect(out.usedCover).toBe(true);
    expect(out.titles).toHaveLength(6);
    expect(Array.from(out.titles[0]!.text).length).toBeLessThanOrEqual(20);
    expect(out.tags).toEqual(["效率", "AI工具"]);
  });

  it("auto-matches account works to publish tasks by title + nearby publish time, enforces dedup/bounds, and syncs library status", async () => {
    const { app, ctx } = await boot(false);
    const persona = ctx.core.personas.create(
      personaInputSchema.parse({ name: "效率测评君", vertical: "工具" }),
    );
    const lib = ctx.core.library.create(
      libraryItemInputSchema.parse({
        personaId: persona.id,
        title: "墨伴 2.0 桌面效率神器实测",
        status: "scripting",
        body: "正文",
      }),
    );

    // Episode 1: linked to library item, scheduled around 2026-12-06T12:00:00Z
    ctx.publishRepo.upsertEpisode({
      id: "ep-moban",
      episode: null,
      name: "墨伴 2.0 桌面效率神器实测",
      dir: "",
      schedule: "2026-12-06T12:00:00Z",
      libraryItemId: lib.id,
    });
    ctx.publishRepo.saveSnapshot("ep-moban", {
      title: "墨伴 2.0 桌面效率神器实测",
      platforms: {
        bilibili: { title: "【实测】墨伴2.0：把桌面工作流提速3倍！" },
        xhs: { title: "墨伴2.0桌面神器实测" },
        douyin: { title: "墨伴2.0效率神器完整体验" },
      },
    });
    ctx.publishRepo.setTask("ep-moban", "bilibili", "awaiting_user", "待发布");
    ctx.publishRepo.setTask("ep-moban", "xhs", "planned", "待填表");
    ctx.publishRepo.setTask("ep-moban", "douyin", "published", "已有链接", {
      url: "https://www.douyin.com/video/existing-keep-me",
      publishedAt: "2026-12-06T12:30:00Z",
    });

    // Episode 2: duplicate title to test 1-to-1 URL dedup (slightly further away in time)
    ctx.publishRepo.upsertEpisode({
      id: "ep-moban-dup",
      episode: null,
      name: "墨伴 2.0 桌面效率神器实测",
      dir: "",
      schedule: "2026-12-02T12:00:00Z",
    });
    ctx.publishRepo.setTask("ep-moban-dup", "bilibili", "planned", "待填表");

    // Episode 3: auto-date placeholder title must NEVER be auto-matched
    ctx.publishRepo.upsertEpisode({
      id: "2026-12-06-01",
      episode: null,
      name: "2026-12-06 #01",
      dir: "",
      schedule: "2026-12-06T12:00:00Z",
    });
    ctx.publishRepo.setTask("2026-12-06-01", "bilibili", "planned", "待填表");

    // Seed publish_account_videos (Bilibili exact-ish with tags/fullwidth + too-old video + placeholder match)
    ctx.publishRepo.saveAccountVideos("bilibili", [
      {
        id: "BV1moban001",
        title: "[实测] 墨伴2.0: 把桌面工作流提速3倍! #效率工具 #AI",
        url: "https://www.bilibili.com/video/BV1moban001/",
        publishedAt: "2026-12-06T15:00:00Z",
        views: 12000,
        likes: 800,
      },
      {
        id: "BV1placeholder",
        title: "2026-12-06 #01",
        url: "https://www.bilibili.com/video/BV1placeholder/",
        publishedAt: "2026-12-06T13:00:00Z",
        views: 100,
        likes: 5,
      },
      {
        id: "BV1old00001",
        title: "墨伴 2.0 桌面效率神器实测",
        url: "https://www.bilibili.com/video/BV1old00001/",
        publishedAt: "2026-10-01T12:00:00Z",
        views: 5000,
        likes: 200,
      },
    ]);
    // Seed douyin video that must NOT overwrite existing URL
    ctx.publishRepo.saveAccountVideos("douyin", [
      {
        id: "dy-new-999",
        title: "墨伴2.0效率神器完整体验",
        url: "https://www.douyin.com/video/dy-new-999",
        publishedAt: "2026-12-06T14:00:00Z",
        views: 3000,
        likes: 100,
      },
    ]);
    // Seed own-account XHS post under alias `xiaohongshu` (clipped/prefixed title in posts table)
    ctx.core.posts.upsert({
      platform: "xiaohongshu",
      postId: "xhs-own-1",
      ownerType: "own",
      authorId: "me",
      authorName: "效率测评君",
      title: "墨伴2.0桌面神器实测｜真香警告 #桌面搭配",
      text: "正文",
      url: "https://www.xiaohongshu.com/explore/xhs-own-1",
      coverUrl: "",
      type: "video",
      duration: 90,
      publishedAt: "2026-12-07T08:00:00Z",
      metrics: { views: 4500, likes: 320, comments: 20, favorites: 150, shares: 10 },
      hashtags: [],
    });

    const matchRes = await app.inject({
      method: "POST",
      url: "/api/publish/match-account-links",
    });
    expect(matchRes.statusCode).toBe(200);
    const body = matchRes.json<{
      matched: number;
      items: Array<{ episodeId: string; platform: string; url: string }>;
    }>();
    expect(body.matched).toBe(2);
    expect(body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          episodeId: "ep-moban",
          platform: "bilibili",
          url: "https://www.bilibili.com/video/BV1moban001/",
        }),
        expect.objectContaining({
          episodeId: "ep-moban",
          platform: "xhs",
          url: "https://www.xiaohongshu.com/explore/xhs-own-1",
        }),
      ]),
    );

    const ep1Tasks = Object.fromEntries(
      ctx.publishRepo.getTasks("ep-moban").map((t) => [t.platform, t]),
    );
    expect(ep1Tasks.bilibili?.state).toBe("published");
    expect(ep1Tasks.bilibili?.url).toBe("https://www.bilibili.com/video/BV1moban001/");
    expect(ep1Tasks.xhs?.state).toBe("published");
    expect(ep1Tasks.xhs?.url).toBe("https://www.xiaohongshu.com/explore/xhs-own-1");
    // Existing URL untouched
    expect(ep1Tasks.douyin?.url).toBe("https://www.douyin.com/video/existing-keep-me");
    // Duplicate episode did NOT reuse BV1moban001 or match >14d old BV1old00001
    expect(ctx.publishRepo.getTasks("ep-moban-dup")[0]?.url).toBeNull();
    // Placeholder title NOT matched
    expect(ctx.publishRepo.getTasks("2026-12-06-01")[0]?.url).toBeNull();
    // Library item synced to "used" (published-in-library status)
    expect(ctx.core.library.get(lib.id)?.status).toBe("used");

    // Re-running direct helper yields 0 new matches (idempotent)
    expect(
      autoMatchAccountVideoLinks(ctx.publishRepo, [
        {
          platform: "bilibili",
          videos: [
            {
              title: "【实测】墨伴2.0：把桌面工作流提速3倍！",
              url: "https://www.bilibili.com/video/BV1moban001/",
              publishedAt: "2026-12-06T15:00:00Z",
            },
          ],
        },
      ]),
    ).toHaveLength(0);
  });

  it("persists agent.apiFormat in runtime-config, resolves matching pi-ai protocol, and handles idle pick-path cancel", async () => {
    const { app } = await boot(false);

    for (const fmt of [
      "openai-responses",
      "anthropic-messages",
      "google-generative-ai",
    ] as const) {
      const patchRes = await app.inject({
        method: "PATCH",
        url: "/api/system/runtime-config",
        payload: {
          agent: {
            provider: "custom",
            model: "brand-new-2026-model",
            apiFormat: fmt,
            baseUrl: "https://example.invalid/v1",
            apiKey: "sk-test-key",
          },
        },
      });
      expect(patchRes.statusCode).toBe(200);
      const view = patchRes.json<{ agent: { apiFormat: string; model: string } }>();
      expect(view.agent.apiFormat).toBe(fmt);
      expect(view.agent.model).toBe("brand-new-2026-model");

      const resolved = resolveAgentModel({
        provider: "custom",
        model: "brand-new-2026-model",
        apiFormat: fmt,
        baseUrl: "https://example.invalid/v1",
        apiKey: "sk-test-key",
        allowEnvFallback: false,
      });
      expect(resolved.model.api).toBe(fmt);
    }

    const cancelRes = await app.inject({
      method: "POST",
      url: "/api/system/pick-path/cancel",
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json()).toEqual({ cancelled: false });
  });
});
