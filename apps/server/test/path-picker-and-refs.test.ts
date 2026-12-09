import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { createAgentTools } from "@maitian/agent";
import { workspacePluginInfo } from "@maitian/publish";
import {
  libraryItemInputSchema,
  personaInputSchema,
  type AgentCard,
} from "@maitian/shared";
import { createApp } from "../src/app.js";
import { loadConfig, REPO_ROOT } from "../src/config.js";
import { createContext, type AppContext } from "../src/context.js";
import {
  buildWindowsFilterString,
  buildWindowsPickerScript,
  formatPickerError,
} from "../src/path-picker.js";

const tempDirs: string[] = [];
let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;

async function boot(demo = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-picker-refs-"));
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
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 });
    }
  }
});

describe("path picker, builtin extension, and agent @ references", () => {
  it("builds safe UTF-8 Windows PowerShell scripts for directory and file picking", () => {
    const dirScript = buildWindowsPickerScript({
      mode: "directory",
      title: "选择'视频'目录\n测试",
    });
    expect(dirScript).toContain("OutputEncoding = [System.Text.Encoding]::UTF8");
    expect(dirScript).toContain("FolderBrowserDialog");
    expect(dirScript).not.toContain("UseDescriptionForTitle");
    expect(dirScript).toContain("'选择''视频''目录 测试'");
    expect(dirScript).toContain("$owner.TopMost = $true");

    const cleaned = formatPickerError({
      stderr:
        '#< CLIXML <Objs><S S="Error">找不到目标属性_x000D__x000A_</S><S S="Error">所在位置 行:16</S></Objs>',
    });
    expect(cleaned).toBe("找不到目标属性");

    const filter = buildWindowsFilterString([
      { name: "图片|PNG", extensions: ["png", ".jpg", "webp"] },
    ]);
    expect(filter).toBe("图片 PNG (*.png;*.jpg;*.webp)|*.png;*.jpg;*.webp|所有文件 (*.*)|*.*");

    const fileScript = buildWindowsPickerScript({
      mode: "file",
      title: "选择头像",
      filters: [{ name: "图片", extensions: ["png"] }],
    });
    expect(fileScript).toContain("OpenFileDialog");
    expect(fileScript).toContain("*.png");
  });

  it("blocks /api/system/pick-path in demo mode and detects/enables builtin extension", async () => {
    const demoBoot = await boot(true);
    const demoRes = await demoBoot.app.inject({
      method: "POST",
      url: "/api/system/pick-path",
      headers: { "content-type": "application/json" },
      payload: { mode: "directory" },
    });
    expect(demoRes.statusCode).toBe(400);
    await demoBoot.app.close();
    demoBoot.ctx.db.close();
    app = undefined;
    ctx = undefined;

    const builtin = workspacePluginInfo(REPO_ROOT);
    expect(builtin).not.toBeNull();
    expect(builtin?.version).toBe("0.5.1");

    const real = await boot(false);
    const sysBefore = await real.app.inject({
      method: "GET",
      url: "/api/publish/legacy/system",
    });
    expect(sysBefore.statusCode).toBe(200);
    const sysJson = sysBefore.json() as {
      health: {
        plugin: {
          installed: boolean;
          builtinDir: string | null;
          builtinVersion: string | null;
        };
      };
    };
    expect(sysJson.health.plugin.builtinDir).toBe(builtin?.dir);
    expect(sysJson.health.plugin.builtinVersion).toBe("0.5.1");

    const enableRes = await real.app.inject({
      method: "POST",
      url: "/api/publish/plugin/use-builtin",
      headers: { "content-type": "application/json" },
      payload: {},
    });
    expect(enableRes.statusCode).toBe(200);
    const enableJson = enableRes.json() as {
      ok: boolean;
      plugin: { source: string; dir: string; version: string };
    };
    expect(enableJson.ok).toBe(true);
    expect(enableJson.plugin.source).toBe("local");
    expect(enableJson.plugin.dir).toBe(builtin?.dir);

    // Reject non-loopback requests to pick-path even when auth key is valid.
    real.ctx.publishConfig.update({ web: { key: "secret-key" } });
    const remoteRes = await real.app.inject({
      method: "POST",
      url: "/api/system/pick-path",
      remoteAddress: "198.51.100.10",
      headers: {
        "content-type": "application/json",
        cookie: "mt_key=secret-key",
      },
      payload: { mode: "directory" },
    });
    expect(remoteRes.statusCode).toBe(403);
  });

  it("lists all 6 @ reference categories, persists message references, and exposes read-only publish_account_works tool", async () => {
    const { app: server, ctx: context } = await boot(false);
    const persona = context.core.personas.create(
      personaInputSchema.parse({ name: "效率工具君", vertical: "AI 工具" }),
    );
    const lib = context.core.library.create(
      libraryItemInputSchema.parse({
        personaId: persona.id,
        title: "第15期：本地知识库复盘脚本",
        status: "scripting",
        body: "这是正文草稿",
      }),
    );
    const insight = context.core.insights.create({
      personaId: persona.id,
      kind: "rule",
      statement: "前 3 秒直接给结果对比图，完播率高出 40%",
    });
    context.core.repositories.benchmarks.add({
      personaId: persona.id,
      platform: "bilibili",
      authorId: "b_author_1",
      name: "硬核工具测评",
      url: "https://space.bilibili.com/123",
      followers: 52000,
      tier: "mid",
      tags: ["效率"],
      note: "节奏快",
    });
    context.core.posts.upsert({
      platform: "bilibili",
      postId: "BV1ref000001",
      ownerType: "benchmark",
      authorId: "b_author_1",
      authorName: "硬核工具测评",
      title: "我把 20 个插件删到只剩 3 个",
      text: "正文摘要",
      url: "https://www.bilibili.com/video/BV1ref000001/",
      coverUrl: "",
      type: "video",
      duration: 360,
      publishedAt: "2026-11-20T10:00:00Z",
      metrics: { views: 88000, likes: 4200, comments: 210, favorites: 1800, shares: 95 },
      hashtags: [],
    });
    context.publishRepo.upsertEpisode({
      id: "ep14-demo",
      episode: 14,
      name: "多平台发布实战",
      dir: "",
      schedule: "2026-11-25T18:00:00+08:00",
    });
    context.publishRepo.setTask("ep14-demo", "bilibili", "published", "已发");
    context.publishRepo.saveAccountVideos("bilibili", [
      {
        id: "BV1hist00001",
        title: "历史爆款：我的剪辑工作流",
        url: "https://www.bilibili.com/video/BV1hist00001/",
        publishedAt: "2026-10-01T10:00:00Z",
        views: 120000,
        likes: 6500,
      },
      {
        id: "BV1hist00002",
        title: "日常更新：键盘开箱",
        url: "https://www.bilibili.com/video/BV1hist00002/",
        publishedAt: "2026-10-15T10:00:00Z",
        views: 9800,
        likes: 320,
      },
    ]);

    const refsRes = await server.inject({
      method: "GET",
      url: `/api/personas/${encodeURIComponent(persona.id)}/agent/references`,
    });
    expect(refsRes.statusCode).toBe(200);
    const refsBody = refsRes.json() as {
      items: Array<{ type: string; id: string; label: string }>;
      counts: Record<string, number>;
    };
    expect(refsBody.counts.library).toBe(1);
    expect(refsBody.counts.account_work).toBe(2);
    expect(refsBody.counts.episode).toBe(1);
    expect(refsBody.counts.benchmark).toBe(1);
    expect(refsBody.counts.post).toBe(1);
    expect(refsBody.counts.insight).toBe(1);

    const searchRes = await server.inject({
      method: "GET",
      url: `/api/personas/${encodeURIComponent(persona.id)}/agent/references?type=account_work&q=${encodeURIComponent("剪辑")}`,
    });
    expect(searchRes.statusCode).toBe(200);
    const searchBody = searchRes.json() as {
      items: Array<{ type: string; id: string; label: string }>;
    };
    expect(searchBody.items).toHaveLength(1);
    expect(searchBody.items[0]!.id).toBe("bilibili:BV1hist00001");

    // Conversation persists structured references on user messages.
    const createdConv = (
      await server.inject({
        method: "POST",
        url: `/api/personas/${encodeURIComponent(persona.id)}/conversations`,
      })
    ).json() as { id: string; revision: number };

    const savedRefs = [
      { type: "library", id: String(lib.id), label: lib.title, meta: "写稿中" },
      {
        type: "account_work",
        id: "bilibili:BV1hist00001",
        label: "历史爆款：我的剪辑工作流",
        meta: "B站",
      },
      { type: "insight", id: String(insight.id), label: "前 3 秒直接给结果对比图" },
    ];
    const patchRes = await server.inject({
      method: "PATCH",
      url: `/api/personas/${encodeURIComponent(persona.id)}/conversations/${createdConv.id}`,
      payload: {
        revision: createdConv.revision,
        messages: [
          {
            id: "u1",
            role: "user",
            content: `对比 @${lib.title} 和 @历史爆款：我的剪辑工作流`,
            references: savedRefs,
            createdAt: "2026-12-06T10:00:00.000Z",
          },
        ],
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const loadedConv = (
      await server.inject({
        method: "GET",
        url: `/api/personas/${encodeURIComponent(persona.id)}/conversations/${createdConv.id}`,
      })
    ).json() as { messages: Array<{ references?: unknown[] }> };
    expect(loadedConv.messages[0]?.references).toEqual(savedRefs);

    // Read-only Agent tool publish_account_works sorts by views & filters query.
    const worksTool = createAgentTools(context.core).find(
      (tool) => tool.name === "publish_account_works",
    );
    expect(worksTool).toBeDefined();
    const toolOut = await worksTool!.execute("call-1", {
      platform: "bilibili",
      sort: "views",
      limit: 5,
    });
    const parsed = JSON.parse(toolOut.content[0]!.text) as {
      totalMatched: number;
      totalViews: number;
      items: Array<{ videoId: string; views: number }>;
    };
    expect(parsed.totalMatched).toBe(2);
    expect(parsed.totalViews).toBe(129800);
    expect(parsed.items[0]?.videoId).toBe("BV1hist00001");
  });

  it("defaults rootPath to ./data/videos and supports HITL choice, rich cards, persona, search, and calendar tools", async () => {
    const { app: server, ctx: context } = await boot(false);
    const sysRes = await server.inject({
      method: "GET",
      url: "/api/publish/legacy/system",
    });
    const sys = sysRes.json() as {
      health: { nas: boolean; rootPath: string; resolvedRootPath: string };
    };
    expect(sys.health.rootPath).toBe("./data/videos");
    expect(sys.health.resolvedRootPath).toBe(path.resolve(REPO_ROOT, "data", "videos"));
    expect(sys.health.nas).toBe(true);

    const emittedCards: AgentCard[] = [];
    const emittedMeta: string[] = [];
    const tools = createAgentTools(context.core, {
      card: (card) => emittedCards.push(card),
      meta: (event) => emittedMeta.push(event),
    });
    const byName = (name: string) => {
      const found = tools.find((t) => t.name === name);
      if (!found) throw new Error(`missing tool ${name}`);
      return found;
    };

    // 1. persona_create & persona_update
    const createdOut = JSON.parse(
      (
        await byName("persona_create").execute("c1", {
          name: "AI 独立开发日记",
          vertical: "独立开发",
          positioning: "记录从 0 到 1 做工具产品的真实过程",
          keywords: ["AI", "独立开发"],
          excludeKeywords: ["币圈"],
        })
      ).content[0]!.text,
    ) as { ok: boolean; persona: { id: string; name: string } };
    expect(createdOut.ok).toBe(true);
    expect(emittedMeta).toContain("personas_changed");
    const pid = createdOut.persona.id;

    await byName("persona_update").execute("c2", {
      personaId: pid,
      cadence: "每周 2 更",
    });
    expect(context.core.personas.get(pid)?.cadence).toBe("每周 2 更");

    // 2. library_search + ui_present_cards
    const note = context.core.library.create(
      libraryItemInputSchema.parse({
        personaId: pid,
        title: "关于冷启动获客的思考",
        status: "saved",
        body: "第一周在小红书发了 3 篇对比测评，转化率比纯教程高出两倍。",
      }),
    );
    const searchOut = JSON.parse(
      (
        await byName("library_search").execute("c3", {
          personaId: pid,
          query: "小红书 转化率",
        })
      ).content[0]!.text,
    ) as { totalMatched: number; items: Array<{ id: number; snippet: string }> };
    expect(searchOut.totalMatched).toBe(1);
    expect(searchOut.items[0]!.id).toBe(note.id);
    expect(searchOut.items[0]!.snippet).toContain("转化率");

    await byName("ui_present_cards").execute("c4", {
      personaId: pid,
      title: "命中笔记",
      items: [{ kind: "library", id: String(note.id), reason: "命中转化率记录" }],
    });

    // 3. schedule_create, schedule_update, calendar_list
    const schOut = JSON.parse(
      (
        await byName("schedule_create").execute("c5", {
          personaId: pid,
          name: "冷启动获客复盘",
          schedule: "2026-12-20",
          episode: 20,
          platforms: ["bilibili", "xiaohongshu"],
          libraryItemId: note.id,
        })
      ).content[0]!.text,
    ) as { ok: boolean; episode: { id: string } };
    expect(schOut.ok).toBe(true);
    expect(context.core.library.get(note.id)?.episodeId).toBe(schOut.episode.id);

    await byName("schedule_update").execute("c6", {
      episodeId: schOut.episode.id,
      schedule: "2026-12-22 19:30",
      addPlatforms: ["douyin"],
    });
    const calOut = JSON.parse(
      (await byName("calendar_list").execute("c7", { month: "2026-12" }))
        .content[0]!.text,
    ) as { scheduledCount: number; busyDays: Record<string, number> };
    expect(calOut.scheduledCount).toBe(1);
    expect(calOut.busyDays["2026-12-22"]).toBe(1);

    // 4. own_baseline_summary + ui_present_link_analysis + ui_ask_choices
    context.publishRepo.saveAccountVideos("bilibili", [
      { id: "BV1base00001", title: "作品A", url: "https://example.com/a", views: 10000, likes: 500 },
      { id: "BV1base00002", title: "作品B", url: "https://example.com/b", views: 30000, likes: 1500 },
    ]);
    const baseOut = JSON.parse(
      (await byName("own_baseline_summary").execute("c8", { platform: "bilibili" }))
        .content[0]!.text,
    ) as { sampleCount: number; avgViews: number };
    expect(baseOut.sampleCount).toBe(2);
    expect(baseOut.avgViews).toBe(20000);

    await byName("ui_present_link_analysis").execute("c9", {
      personaId: pid,
      platform: "bilibili",
      url: "https://www.bilibili.com/video/BV1viral00001/",
      title: "3 分钟看懂冷启动",
      authorName: "测试作者",
      hook: "90% 的独立开发者死在第一周",
      whyViral: ["反常识开头", "数据透明"],
      takeaways: ["用真实后台截图开场"],
    });

    await byName("ui_ask_choices").execute("c10", {
      question: "你想先推进哪一步？",
      mode: "single",
      options: [
        { id: "a", label: "存入内容库", recommended: true },
        { id: "b", label: "改写成口播脚本" },
      ],
    });

    const choiceCard = emittedCards.find((c) => c.type === "choice");
    const linkCard = emittedCards.find((c) => c.type === "link_analysis");
    expect(choiceCard).toBeDefined();
    expect(linkCard).toBeDefined();

    // 5. Persist cards (including HITL answered state) in conversation history
    const conv = (
      await server.inject({
        method: "POST",
        url: `/api/personas/${encodeURIComponent(pid)}/conversations`,
      })
    ).json() as { id: string; revision: number };
    const answeredChoice: AgentCard = {
      ...(choiceCard as Extract<AgentCard, { type: "choice" }>),
      answered: {
        selectedIds: ["a"],
        selectedLabels: ["存入内容库"],
        answeredAt: "2026-12-06T12:00:00.000Z",
      },
    };
    const saveRes = await server.inject({
      method: "PATCH",
      url: `/api/personas/${encodeURIComponent(pid)}/conversations/${conv.id}`,
      payload: {
        revision: conv.revision,
        messages: [
          {
            id: "a1",
            role: "assistant",
            content: "请选择下一步：",
            cards: [linkCard!, answeredChoice],
            createdAt: "2026-12-06T12:00:00.000Z",
          },
        ],
      },
    });
    expect(saveRes.statusCode).toBe(200);
    const reloaded = (
      await server.inject({
        method: "GET",
        url: `/api/personas/${encodeURIComponent(pid)}/conversations/${conv.id}`,
      })
    ).json() as { messages: Array<{ cards?: AgentCard[] }> };
    expect(reloaded.messages[0]?.cards).toHaveLength(2);
    expect(
      (reloaded.messages[0]?.cards?.[1] as Extract<AgentCard, { type: "choice" }>)
        ?.answered?.selectedIds,
    ).toEqual(["a"]);
  });
});
