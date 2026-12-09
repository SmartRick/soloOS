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

describe("discovery isolation, benchmark billing, and unified review", () => {
  it("avoids double profile billing on benchmark add with sync=true", async () => {
    const db = openDatabase(":memory:");
    const called: string[] = [];
    const fake = {
      call: async (capability: string) => {
        called.push(capability);
        if (capability === "douyin.users.get") {
          return {
            code: "ok",
            request_id: "r1",
            data: {
              item: {
                id: "u-1",
                name: "对标作者",
                username: "bench",
                url: "https://www.douyin.com/user/u-1",
                bio: "bio",
                metrics: { followers: 5000, posts: 10 },
              },
            },
            meta: {},
          };
        }
        if (capability === "douyin.users.videos.list") {
          return {
            code: "ok",
            request_id: "r2",
            data: { items: [] },
            meta: {},
          };
        }
        throw new Error(`unexpected capability: ${capability}`);
      },
    } as unknown as DataXClient;

    const services = createCoreServices(db, fake);
    const persona = services.personas.create({
      name: "账单测试",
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

    const added = await services.benchmarks.add(persona.id, {
      platform: "douyin",
      id: "u-1",
      name: "",
      tags: [],
      note: "",
      sync: true,
    });
    expect(added.synced).toBe(true);
    expect(called.filter((c) => c === "douyin.users.get")).toHaveLength(1);
    expect(called).toEqual(["douyin.users.get", "douyin.users.videos.list"]);
    db.close();
  });

  it("isolates discovery posts per persona, preserves real authorId, and skips ignored items", async () => {
    const db = openDatabase(":memory:");
    const fake = {
      call: async (capability: string) => {
        if (capability === "douyin.videos.search") {
          return {
            code: "ok",
            request_id: "s1",
            data: {
              items: [
                {
                  id: "shared-post",
                  url: "https://www.douyin.com/video/shared-post",
                  type: "video",
                  title: "黄金三章实战",
                  text: "黄金三章实战",
                  published_at: new Date().toISOString(),
                  author: { id: "", name: "原作者", username: "orig" },
                  metrics: { likes: 500, comments: 40, favorites: 120, shares: 30 },
                },
                {
                  id: "p1-only-post",
                  url: "https://www.douyin.com/video/p1-only-post",
                  type: "video",
                  title: "黄金三章技巧二",
                  text: "黄金三章技巧二",
                  published_at: new Date().toISOString(),
                  author: { id: "author-2", name: "作者二", username: "a2" },
                  metrics: { likes: 300, comments: 20, favorites: 60, shares: 10 },
                },
              ],
            },
            meta: {},
          };
        }
        return { code: "ok", request_id: "t1", data: { items: [] }, meta: {} };
      },
    } as unknown as DataXClient;

    const services = createCoreServices(db, fake);
    const p1 = services.personas.create({
      name: "画像一",
      vertical: "写作",
      positioning: "",
      audience: "",
      goal: "",
      motivation: "",
      tone: "",
      taboos: [],
      formats: [],
      cadence: "",
      keywords: [{ keyword: "黄金三章", kind: "search", weight: 3 }],
    });
    const p2 = services.personas.create({
      name: "画像二",
      vertical: "烘焙",
      positioning: "",
      audience: "",
      goal: "",
      motivation: "",
      tone: "",
      taboos: [],
      formats: [],
      cadence: "",
      keywords: [{ keyword: "法棍", kind: "include", weight: 1 }],
    });

    // Existing benchmark post should retain its real authorId & ownerType
    services.posts.upsert(
      {
        platform: "douyin",
        postId: "shared-post",
        ownerType: "benchmark",
        authorId: "real-author",
        authorName: "原作者",
        title: "黄金三章实战",
        text: "黄金三章实战",
        url: "https://www.douyin.com/video/shared-post",
        type: "video",
        publishedAt: new Date().toISOString(),
        duration: 60,
        coverUrl: "",
        hashtags: [],
        metrics: { views: null, likes: 500, comments: 40, favorites: 120, shares: 30 },
      },
      {},
    );

    await services.discovery.collect(p1.id, ["douyin"]);
    const stored = services.posts.get("douyin", "shared-post");
    expect(stored?.authorId).toBe("real-author");
    expect(stored?.ownerType).toBe("benchmark");

    const rec1 = await services.discovery.recommend(p1.id);
    expect(rec1.map((r) => r.postId)).toContain("p1-only-post");

    // Persona 2 must not receive Persona 1's discovery posts
    const rec2 = await services.discovery.recommend(p2.id);
    expect(rec2.map((r) => r.postId)).not.toContain("p1-only-post");

    // Marking a recommendation ignored removes it from future recommend() runs
    const storedRecs = services.recommendations.list(p1.id);
    const target = storedRecs.find((r) => r.postId === "p1-only-post")!;
    services.recommendations.setStatus(target.id, "ignored");
    const rec1After = await services.discovery.recommend(p1.id);
    expect(rec1After.map((r) => r.postId)).not.toContain("p1-only-post");
    db.close();
  });

  it("includes publish metrics and insights in daily review snapshot", async () => {
    const db = openDatabase(":memory:");
    const services = createCoreServices(db, fakeDatax);
    const persona = services.personas.create({
      name: "复盘测试",
      vertical: "效率",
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
    const lib = services.library.create({
      personaId: persona.id,
      kind: "topic",
      status: "used",
      title: "联动期数",
      angle: "",
      body: "",
      notes: "",
      tags: [],
    });
    services.publishRepo.upsertEpisode({
      id: "ep-rev-1",
      episode: 1,
      name: "联动期数",
      dir: "",
      libraryItemId: lib.id,
    });
    services.library.update(lib.id, { episodeId: "ep-rev-1" });
    services.publishRepo.setTask("ep-rev-1", "bilibili", "published", "");
    services.publishRepo.setTask("ep-rev-1", "xhs", "awaiting_user", "");
    services.publishRepo.saveMetric("2026-12-06", "ep-rev-1", "bilibili", {
      views: 12000,
      likes: 600,
    });
    services.publishRepo.saveFollowers("bilibili", { total: 8500 });

    const snap = await services.review.daily(persona.id, { day: "2026-12-06" });
    const metrics = snap.metrics as {
      publish?: {
        episodes: number;
        linkedEpisodes: number;
        publishedTasks: number;
        awaitingTasks: number;
        totalViews: number;
        totalFollowers: number;
      };
    };
    expect(metrics.publish?.episodes).toBe(1);
    expect(metrics.publish?.linkedEpisodes).toBe(1);
    expect(metrics.publish?.publishedTasks).toBe(1);
    expect(metrics.publish?.awaitingTasks).toBe(1);
    expect(metrics.publish?.totalViews).toBe(12000);
    expect(metrics.publish?.totalFollowers).toBe(8500);
    expect(snap.summary).toContain("发布");
    db.close();
  });
});
