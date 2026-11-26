import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { CoreServices } from "@maitian/core";
import type { Platform } from "@maitian/shared";

function text(value: unknown): {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
} {
  return {
    content: [
      {
        type: "text",
        text:
          typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
    details: {},
  };
}

function jsonSchema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return { type: "object", properties, required, additionalProperties: false };
}

export function createAgentTools(services: CoreServices): AgentTool<any>[] {
  const personaList: AgentTool<any> = {
    name: "persona_list",
    label: "画像列表",
    description:
      "列出所有创作画像，返回 id、名称、赛道、关键词和平台账号数量。",
    parameters: jsonSchema({}),
    execute: async () =>
      text(
        services.personas.list().map((persona) => ({
          id: persona.id,
          name: persona.name,
          vertical: persona.vertical,
          positioning: persona.positioning,
          targetFollowers: [
            persona.targetFollowersMin,
            persona.targetFollowersMax,
          ],
          keywords: persona.keywords.map((keyword) => keyword.keyword),
          accounts: services.accounts.list(persona.id).map((account) => ({
            platform: account.platform,
            displayName: account.displayName,
            uid: account.uid,
          })),
        })),
      ),
  };

  const personaContext: AgentTool<any> = {
    name: "persona_context",
    label: "画像上下文",
    description:
      "读取一个画像的完整上下文：定位、受众、目标、关键词、账号、对标账号和最近洞察。",
    parameters: jsonSchema({ personaId: { type: "string" } }, ["personaId"]),
    execute: async (_id, params) => {
      const context = services.personas.context(params.personaId);
      if (!context) throw new Error(`persona not found: ${params.personaId}`);
      return text(context);
    },
  };

  const benchmarkList: AgentTool<any> = {
    name: "benchmark_list",
    label: "对标账号列表",
    description: "列出某个画像的对标账号、粉丝量级、作品数和最近同步时间。",
    parameters: jsonSchema({ personaId: { type: "string" } }, ["personaId"]),
    execute: async (_id, params) =>
      text(services.benchmarks.list(params.personaId)),
  };

  const benchmarkAdd: AgentTool<any> = {
    name: "benchmark_add",
    label: "添加对标账号",
    description:
      "通过小红书/抖音等平台的主页链接或账号 ID 添加对标账号，会调用 DataXAPI 解析资料并同步最近作品。该操作会产生少量 API 费用。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        url: { type: "string", description: "主页链接或分享文本" },
        id: { type: "string", description: "平台账号 ID；与 url 二选一" },
        platform: {
          type: "string",
          enum: [
            "xiaohongshu",
            "douyin",
            "bilibili",
            "kuaishou",
            "channels",
            "youtube",
            "x",
            "instagram",
            "threads",
          ],
        },
        note: { type: "string" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) =>
      text(
        await services.benchmarks.add(params.personaId, {
          url: params.url,
          id: params.id,
          platform: params.platform as Platform | undefined,
          tags: [],
          note: params.note ?? "",
          sync: true,
        }),
      ),
  };

  const benchmarkSync: AgentTool<any> = {
    name: "benchmark_sync",
    label: "同步对标账号",
    description:
      "重新拉取一个对标账号的资料和最近作品，更新粉丝量、基线和作品指标。会产生 API 费用。",
    parameters: jsonSchema({ benchmarkId: { type: "number" } }, [
      "benchmarkId",
    ]),
    execute: async (_id, params) =>
      text(await services.benchmarks.sync(params.benchmarkId)),
  };

  const postsList: AgentTool<any> = {
    name: "posts_list",
    label: "对标内容列表",
    description:
      "列出某个画像已采集的对标内容，可按平台过滤。返回标题、作者、指标、发布时间和链接。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string" },
        limit: { type: "number" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) =>
      text(
        services.posts.listByPersona(
          params.personaId,
          Math.min(Math.max(Number(params.limit ?? 30), 1), 100),
          params.platform as Platform | undefined,
        ),
      ),
  };

  const archiveCalls: AgentTool<any> = {
    name: "archive_calls",
    label: "查询 DataXAPI 存档",
    description:
      "查询历史 DataXAPI 调用记录和响应存档。可按能力名（如 douyin.users.get）或关键词搜索，用于复用已经花钱拿到的数据。",
    parameters: jsonSchema({
      capability: { type: "string" },
      query: { type: "string" },
      limit: { type: "number" },
    }),
    execute: async (_id, params) =>
      text(
        services.archive.calls({
          capability: params.capability,
          query: params.query,
          limit: Math.min(Math.max(Number(params.limit ?? 20), 1), 100),
        }),
      ),
  };

  const archiveMedia: AgentTool<any> = {
    name: "archive_media",
    label: "查询媒体存档",
    description:
      "查询已经下载归档的视频/图片素材，可按平台和内容 ID 过滤。返回本地路径、大小和 sha256。",
    parameters: jsonSchema({
      platform: { type: "string" },
      postId: { type: "string" },
      limit: { type: "number" },
    }),
    execute: async (_id, params) =>
      text(
        services.archive.media({
          platform: params.platform,
          postId: params.postId,
          limit: Math.min(Math.max(Number(params.limit ?? 20), 1), 100),
        }),
      ),
  };

  const librarySave: AgentTool<any> = {
    name: "library_save",
    label: "保存到内容库",
    description:
      "把对标内容保存到指定画像的统一内容库。kind=inspiration 对应待整理，kind=topic 对应已计划；重复收藏保留已有草稿和进度。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string" },
        postId: { type: "string" },
        title: { type: "string" },
        kind: { type: "string", enum: ["inspiration", "topic"] },
        angle: { type: "string" },
        notes: { type: "string" },
      },
      ["personaId", "platform", "postId"],
    ),
    execute: async (_id, params) => {
      const post = services.posts.get(
        params.platform as Platform,
        params.postId,
      );
      return text(
        services.library.create({
          personaId: params.personaId,
          kind:
            (params.kind as "inspiration" | "topic" | undefined) ??
            "inspiration",
          status: params.kind === "topic" ? "selected" : "saved",
          title: params.title ?? post?.title ?? "",
          angle: params.angle ?? "",
          notes: params.notes ?? "",
          tags: [],
          platform: params.platform as Platform,
          postId: params.postId,
        }),
      );
    },
  };

  const libraryList: AgentTool<any> = {
    name: "library_list",
    label: "内容库列表",
    description:
      "列出指定画像的内容库，status 可按待整理(saved/inbox)、已计划(selected)、创作中(scripting)、已完成(used)、归档(archived) 筛选。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        status: { type: "string" },
        kind: { type: "string" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) =>
      text(services.library.list(params.personaId, params.status, params.kind)),
  };

  const insightsSearch: AgentTool<any> = {
    name: "insights_search",
    label: "检索长期记忆",
    description:
      "在某个画像的长期记忆里搜索历史洞察（选题、钩子、结构、发布时间等）。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        query: { type: "string" },
        limit: { type: "number" },
      },
      ["personaId", "query"],
    ),
    execute: async (_id, params) =>
      text(
        services.insights.search(
          params.personaId,
          params.query,
          Math.min(Number(params.limit ?? 10), 50),
        ),
      ),
  };

  const insightWrite: AgentTool<any> = {
    name: "insight_write",
    label: "写入长期记忆",
    description:
      "把一条有证据的结论写入某个画像的长期记忆，供后续推荐和复盘使用。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        statement: { type: "string" },
        kind: { type: "string" },
        evidence: { type: "object" },
        confidence: { type: "number" },
      },
      ["personaId", "statement"],
    ),
    execute: async (_id, params) =>
      text(
        services.insights.create({
          personaId: params.personaId,
          statement: params.statement,
          kind: params.kind ?? "note",
          evidence: params.evidence ?? {},
          confidence: params.confidence,
          source: "agent",
        }),
      ),
  };

  const spendToday: AgentTool<any> = {
    name: "spend_today",
    label: "今日 API 花费",
    description: "查看今天 DataXAPI 的总花费和按能力拆分。",
    parameters: jsonSchema({}),
    execute: async () => text(services.archive.spend()),
  };

  return [
    personaList,
    personaContext,
    benchmarkList,
    benchmarkAdd,
    benchmarkSync,
    postsList,
    archiveCalls,
    archiveMedia,
    librarySave,
    libraryList,
    insightsSearch,
    insightWrite,
    spendToday,
  ];
}
