import { describe, expect, it } from "vitest";
import { openDatabase } from "@maitian/db";
import { createCoreServices } from "../src/index.js";
import type { DataXClient } from "@maitian/datax";

const fakeDatax = {} as DataXClient;

describe("core services", () => {
  it("creates personas and routes accounts to the right persona", () => {
    const db = openDatabase(":memory:");
    const services = createCoreServices(db, fakeDatax);
    const persona = services.personas.create({
      name: "小说写作技巧",
      vertical: "网文写作",
      positioning: "帮新人作者写出能签约的开篇",
      audience: "18-30 岁新人作者",
      goal: "涨粉",
      motivation: "",
      tone: "直接",
      taboos: ["洗稿"],
      formats: ["口播"],
      cadence: "每周 3 条",
      keywords: [{ keyword: "黄金三章", kind: "include", weight: 1 }],
    });

    const account = services.accounts.add(persona.id, {
      platform: "xiaohongshu",
      displayName: "小说号",
      uid: "uid-1",
      enabled: true,
    });
    expect(account.personaId).toBe(persona.id);
    expect(account.id).toBe("xiaohongshu");
    expect(services.accounts.list(persona.id)).toHaveLength(1);

    const other = services.personas.create({
      name: "知识管理",
      vertical: "PKM",
      positioning: "",
      audience: "",
      goal: "",
      motivation: "",
      tone: "",
      taboos: [],
      formats: [],
      cadence: "",
      keywords: [],
    });
    expect(services.accounts.list(other.id)).toHaveLength(0);
    expect(services.personas.context(persona.id)?.accounts).toHaveLength(1);
    db.close();
  });
});


describe("content import", () => {
  it("imports a video link into a folder and a benchmark without extra sync calls", async () => {
    const db = openDatabase(":memory:");
    const calls: Array<{ capability: string; params: Record<string, unknown> }> = [];
    const envelope = (item: unknown) => ({
      code: "ok",
      request_id: "req",
      data: { item },
      meta: {},
    });
    const fake = {
      call: async (capability: string, params: Record<string, unknown>) => {
        calls.push({ capability, params });
        if (capability === "douyin.videos.get") {
          return envelope({
            id: "video-1",
            url: "https://www.douyin.com/video/video-1",
            type: "video",
            title: "A useful video",
            text: "A useful video",
            published_at: "2026-11-01T00:00:00.000Z",
            author: { id: "author-1", name: "Creator", username: "creator" },
            metrics: { likes: 120, comments: 8, favorites: 30, shares: 4 },
          });
        }
        if (capability === "douyin.videos.media.get") {
          return envelope({
            post_id: "video-1",
            type: "video",
            files: [{ kind: "cover", url: "https://cdn.example/cover.webp" }],
          });
        }
        if (capability === "douyin.users.get") {
          return envelope({
            id: "author-1",
            name: "Creator",
            username: "creator",
            url: "https://www.douyin.com/user/author-1",
            bio: "Makes useful things",
            metrics: { followers: 12345, posts: 88 },
          });
        }
        throw new Error("unexpected capability: " + capability);
      },
    } as unknown as DataXClient;
    const services = createCoreServices(db, fake);
    const persona = services.personas.create({
      name: "Import test",
      vertical: "AI",
      positioning: "",
      audience: "",
      goal: "",
      motivation: "",
      tone: "",
      taboos: [],
      formats: [],
      cadence: "",
      keywords: [],
    });

    const result = await services.content.importLink(persona.id, {
      url: "https://www.douyin.com/video/video-1",
      target: "both",
      folderName: "Linked",
      sync: false,
    });

    expect(result.platform).toBe("douyin");
    expect(result.kind).toBe("post");
    expect(result.author?.followers).toBe(12345);
    expect(result.benchmark?.id).toBeTruthy();
    expect(result.benchmark?.followers).toBe(12345);
    expect(result.libraryItem?.title).toBe("A useful video");
    expect(result.libraryItem?.coverUrl).toContain("cover.webp");
    expect(result.libraryItem?.folderId).toBeTruthy();
    expect(services.library.listFolders(persona.id)[0]?.name).toBe("Linked");
    expect(calls.map((call) => call.capability)).toEqual([
      "douyin.videos.get",
      "douyin.videos.media.get",
      "douyin.users.get",
    ]);

    const again = await services.content.importLink(persona.id, {
      url: "https://www.douyin.com/video/video-1",
      target: "both",
      folderName: "Linked",
      sync: false,
    });
    expect(again.libraryItem?.id).toBe(result.libraryItem?.id);
    expect(again.libraryItem?.revision).toBe(0);
    expect(again.warnings.join(" ")).toContain("已在内容库");
    db.close();
  });
});


describe("content analysis", () => {
  it("turns DataX transcript segments into SRT and deterministic features", async () => {
    const db = openDatabase(":memory:");
    const fake = {
      call: async (capability: string) => {
        expect(capability).toBe("douyin.videos.transcript.get");
        return {
          code: "ok",
          request_id: "req",
          data: {
            item: {
              post_id: "video-transcript",
              status: "done",
              text: "为什么你的开头没人看？\n我来拆三个问题。\n先看第一句。",
              duration: 12.4,
              ext: { source: "captions" },
              segments: [
                { start: 0.2, end: 2.1, text: "为什么你的开头没人看？" },
                { start: 2.2, end: 6.0, text: "我来拆三个问题。" },
                { start: 6.1, end: 11.8, text: "先看第一句。" },
              ],
            },
          },
          meta: {},
        };
      },
    } as unknown as DataXClient;
    const services = createCoreServices(db, fake);
    const persona = services.personas.create({
      name: "Analysis test",
      vertical: "AI",
      positioning: "",
      audience: "",
      goal: "",
      motivation: "",
      tone: "",
      taboos: [],
      formats: [],
      cadence: "",
      keywords: [],
    });
    const post = {
      platform: "douyin" as const,
      postId: "video-transcript",
      ownerType: "benchmark" as const,
      authorId: "author",
      authorName: "Author",
      title: "Why your hook fails",
      text: "Why your hook fails",
      url: "https://example.com/video",
      type: "video",
      publishedAt: null,
      duration: 12,
      coverUrl: "",
      hashtags: [],
      metrics: { views: null, likes: 10, comments: 2, favorites: 1, shares: 0 },
      firstSeenAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    };
    services.posts.upsert(post, {});
    const result = await services.analysis.analyze(post);
    expect(result.pending).toBe(false);
    if (result.pending) return;
    expect(result.analysis.transcript).toContain("三个问题");
    expect(result.analysis.srt).toContain("00:00:00,200 --> 00:00:02,100");
    expect(result.analysis.features.hookType).toBe("提问");
    expect(result.analysis.features.segmentCount).toBe(3);
    expect(result.analysis.analysis.hasCta).toBe(false);
    expect(persona.id).toBeTruthy();
    db.close();
  });
});
