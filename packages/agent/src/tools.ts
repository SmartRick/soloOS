import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { CoreServices } from "@maitian/core";
import type { LibraryStatus, Platform } from "@maitian/shared";
import {
  createExtendedAgentTools,
  type AgentUiEmitter,
} from "./tools-extended.js";

export type { AgentUiEmitter };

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

const PLATFORM_VALUES = [
  "xiaohongshu",
  "douyin",
  "bilibili",
  "kuaishou",
  "channels",
  "youtube",
  "x",
  "instagram",
  "threads",
];

const STATUS_VALUES = ["saved", "scripting", "used", "archived"];

export function createAgentTools(
  services: CoreServices,
  emit?: AgentUiEmitter,
): AgentTool<any>[] {
  const personaList: AgentTool<any> = {
    name: "persona_list",
    label: "画像列表",
    description:
      "列出所有创作画像，返回 id、名称、赛道、定位、目标粉丝区间、关键词和账号数量。选择 personaId 前先调用它。",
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
      "读取一个画像的完整上下文：定位、受众、目标、文风、红线、关键词、自有账号、对标账号和最近洞察。回答判断类问题前应优先读取。",
    parameters: jsonSchema({ personaId: { type: "string" } }, ["personaId"]),
    execute: async (_id, params) => {
      const context = services.personas.context(params.personaId);
      if (!context) throw new Error(`persona not found: ${params.personaId}`);
      return text(context);
    },
  };

  const accountList: AgentTool<any> = {
    name: "account_list",
    label: "自有账号列表",
    description: "列出某个画像已登记的自有平台账号和登录配置状态。",
    parameters: jsonSchema({ personaId: { type: "string" } }, ["personaId"]),
    execute: async (_id, params) =>
      text(services.accounts.list(params.personaId)),
  };

  const benchmarkList: AgentTool<any> = {
    name: "benchmark_list",
    label: "对标账号列表",
    description:
      "列出某个画像的对标账号、平台、粉丝量、tier、作品数、标签和最近同步时间。判断跟谁学时使用。",
    parameters: jsonSchema({ personaId: { type: "string" } }, ["personaId"]),
    execute: async (_id, params) =>
      text(services.benchmarks.list(params.personaId)),
  };

  const benchmarkAdd: AgentTool<any> = {
    name: "benchmark_add",
    label: "添加对标账号",
    description:
      "通过账号主页链接或平台账号 ID 添加对标账号，并可选同步最近作品。需要作品链接时改用 content_import。该操作会产生少量 DataXAPI 费用。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        url: { type: "string", description: "账号主页链接或分享文本" },
        id: { type: "string", description: "平台账号 ID；与 url 二选一" },
        platform: { type: "string", enum: PLATFORM_VALUES },
        note: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        sync: { type: "boolean", description: "默认 true，同步最近作品" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) =>
      text(
        await services.benchmarks.add(params.personaId, {
          url: params.url,
          id: params.id,
          platform: params.platform as Platform | undefined,
          tags: params.tags ?? [],
          note: params.note ?? "",
          sync: params.sync !== false,
        }),
      ),
  };

  const benchmarkSync: AgentTool<any> = {
    name: "benchmark_sync",
    label: "同步对标账号",
    description:
      "重新拉取一个对标账号的资料和最近作品，更新粉丝、基线和作品指标。会产生 API 费用。",
    parameters: jsonSchema(
      { personaId: { type: "string" }, benchmarkId: { type: "number" } },
      ["personaId", "benchmarkId"],
    ),
    execute: async (_id, params) => {
      const benchmark = services.benchmarks
        .list(params.personaId)
        .find((item) => item.id === params.benchmarkId);
      if (!benchmark)
        throw new Error(`对标账号不存在或不属于当前画像：${params.benchmarkId}`);
      return text(await services.benchmarks.sync(params.benchmarkId));
    },
  };

  const postsList: AgentTool<any> = {
    name: "posts_list",
    label: "对标内容列表",
    description:
      "列出某个画像已采集的对标内容，可按平台过滤。返回标题、作者、互动指标、发布时间和链接。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string", enum: PLATFORM_VALUES },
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

  const contentGet: AgentTool<any> = {
    name: "content_get",
    label: "读取内容详情",
    description:
      "读取一条已采集内容或一个公开作品链接的详情，返回作品、作者和当前画像的内容库状态。传 url 时会调用 DataXAPI（可能计费）；传 platform + postId 时只读本地库。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        url: { type: "string" },
        platform: { type: "string", enum: PLATFORM_VALUES },
        postId: { type: "string" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) => {
      if (params.url) {
        const resolved = await services.content.resolve(params.url);
        return text({
          ...resolved,
          libraryItem:
            resolved.post == null
              ? null
              : services.library.findBySource(
                  params.personaId,
                  resolved.platform,
                  resolved.post.postId,
                ),
        });
      }
      if (!params.platform || !params.postId)
        throw new Error("需要 url，或 platform + postId");
      const post = services.posts.get(
        params.platform as Platform,
        params.postId,
      );
      if (!post) throw new Error("本地没有这条内容，请用 url 拉取");
      if (
        !services.posts.belongsToPersona(
          params.personaId,
          post.platform,
          post.postId,
        )
      )
        throw new Error("这条内容不属于当前画像");
      return text({
        post,
        author: services.repositories.authors.get(
          post.platform,
          post.authorId,
        ),
        history: services.posts.history(post.platform, post.postId),
        libraryItem: services.library.findBySource(
          params.personaId,
          post.platform,
          post.postId,
        ),
      });
    },
  };

  const contentImport: AgentTool<any> = {
    name: "content_import",
    label: "从链接导入作品或对标",
    description:
      "给一条小红书/抖音/B站等公开链接：作品链接会抓取作品和作者，可加入内容库、加入对标或两者都做；账号主页链接会加入对标。默认 target=library。folderName 不存在时会创建文件夹。会产生 DataXAPI 费用；sync=true 还会拉取最近作品。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        url: { type: "string", description: "作品链接、账号主页或分享文本" },
        target: {
          type: "string",
          enum: ["library", "benchmark", "both"],
          description: "默认 library",
        },
        title: { type: "string" },
        notes: { type: "string" },
        angle: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        folderId: { type: "number" },
        folderName: { type: "string" },
        sync: { type: "boolean" },
      },
      ["personaId", "url"],
    ),
    execute: async (_id, params) =>
      text(await services.content.importLink(params.personaId, params)),
  };

  const recommendationsList: AgentTool<any> = {
    name: "recommendations_list",
    label: "每日推荐列表",
    description:
      "列出某个画像某天的推荐内容，含匹配分、理由、证据、作者与指标。按日期查询时传 day（YYYY-MM-DD）。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        day: { type: "string" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) => {
      const days = services.recommendations.days(params.personaId);
      return text({
        days,
        day: params.day || days[0] || "",
        items: services.recommendations.list(params.personaId, params.day),
      });
    },
  };

  const discoverRun: AgentTool<any> = {
    name: "discover_run",
    label: "重新采集并推荐",
    description:
      "按当前画像关键词和对标账号重新采集内容并生成推荐。会产生明显 DataXAPI 费用。只在用户明确要求更新情报时调用。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platforms: {
          type: "array",
          items: { type: "string", enum: PLATFORM_VALUES },
        },
      },
      ["personaId"],
    ),
    execute: async (_id, params) =>
      text(
        await services.discovery.collect(
          params.personaId,
          (params.platforms ?? ["douyin", "xiaohongshu"]) as Platform[],
        ),
      ),
  };

  const libraryList: AgentTool<any> = {
    name: "library_list",
    label: "内容库列表",
    description:
      "列出指定画像的内容库，可按 status（saved 待整理、scripting 创作中、used 已完成、archived 归档）和 folderId 筛选。草稿正文返回在 body 字段。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        status: { type: "string", enum: STATUS_VALUES },
        folderId: { type: "number" },
        limit: { type: "number" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) => {
      const items = services.library.list(
        params.personaId,
        params.status,
        undefined,
      );
      const filtered =
        params.folderId === undefined
          ? items
          : items.filter((item) => item.folderId === params.folderId);
      return text(filtered.slice(0, Math.min(Number(params.limit ?? 100), 200)));
    },
  };

  const libraryGet: AgentTool<any> = {
    name: "library_get",
    label: "读取内容库条目",
    description:
      "读取一条内容库条目，包含标题、角度、稿件正文 body、素材备注 notes、阶段、文件夹、版本号和来源作品链接。",
    parameters: jsonSchema(
      { personaId: { type: "string" }, itemId: { type: "number" } },
      ["personaId", "itemId"],
    ),
    execute: async (_id, params) => {
      const item = services.library.get(params.itemId);
      if (!item || item.personaId !== params.personaId)
        throw new Error(`内容不存在或不属于当前画像：${params.itemId}`);
      const post = item.postId
        ? services.posts.get(item.platform as Platform, item.postId)
        : null;
      return text({ item, post });
    },
  };

  const libraryCreate: AgentTool<any> = {
    name: "library_create",
    label: "新建内容库条目",
    description:
      "在当前画像内容库新建一条手工内容（不依赖来源链接），可指定标题、角度、稿件正文、素材备注、阶段和文件夹。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        title: { type: "string" },
        angle: { type: "string" },
        body: { type: "string" },
        notes: { type: "string" },
        status: { type: "string", enum: STATUS_VALUES },
        platform: { type: "string", enum: PLATFORM_VALUES },
        folderId: { type: "number" },
        tags: { type: "array", items: { type: "string" } },
      },
      ["personaId", "title"],
    ),
    execute: async (_id, params) => {
      const status = (params.status ?? "saved") as LibraryStatus;
      return text(
        services.library.create({
          personaId: params.personaId,
          kind: status === "saved" ? "inspiration" : "topic",
          status,
          title: params.title,
          angle: params.angle ?? "",
          body: params.body ?? "",
          notes: params.notes ?? "",
          tags: params.tags ?? [],
          platform: params.platform as Platform | undefined,
          folderId: params.folderId,
        }),
      );
    },
  };

  const libraryPropose: AgentTool<any> = {
    name: "library_propose",
    label: "提交内容库修改建议",
    description:
      "对内容库稿件的修改先写成待确认建议，不直接改稿件。用户会在内容库编辑窗口查看 diff 后决定是否应用。传 expectedRevision（刚读取的 revision）作为基线；用户给字数上限时传 maxChars。除非用户明确要求跳过确认，否则优先用这个工具。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        itemId: { type: "number" },
        expectedRevision: { type: "number" },
        summary: {
          type: "string",
          description: "用一句话说明改了什么、为什么",
        },
        title: { type: "string" },
        angle: { type: "string" },
        body: { type: "string" },
        notes: { type: "string" },
        status: { type: "string", enum: STATUS_VALUES },
        folderId: { type: ["number", "null"] },
        tags: { type: "array", items: { type: "string" } },
        maxChars: {
          type: "number",
          description: "用户要求的正文字数上限；提供时会拒绝超限的正文",
        },
      },
      ["personaId", "itemId"],
    ),
    execute: async (_id, params) => {
      const {
        personaId,
        itemId,
        expectedRevision,
        maxChars,
        summary,
        ...patch
      } = params;
      const existing = services.library.get(itemId);
      if (!existing || existing.personaId !== personaId)
        throw new Error(`内容不存在或不属于当前画像：${itemId}`);
      if (
        maxChars != null &&
        typeof patch.body === "string" &&
        patch.body.length > Number(maxChars)
      )
        throw new Error(
          `正文当前 ${patch.body.length} 字，超过用户上限 ${maxChars} 字。请压缩后重试；不要提交超限版本。`,
        );
      const proposal = services.libraryProposals.create({
        personaId,
        itemId,
        baseRevision: expectedRevision,
        summary,
        patch,
      });
      emit?.card({
        id: `proposal-${proposal.id}`,
        type: "collection",
        title: "已提交待确认修改建议",
        layout: "single",
        items: [
          {
            kind: "proposal",
            id: proposal.id,
            itemId: existing.id,
            title: existing.title || `内容 ${existing.id}`,
            summary: summary || "已生成修改建议，请在内容库对比 diff 后确认应用",
            status: proposal.status,
            baseRevision: proposal.baseRevision,
          },
        ],
      });
      return text({
        proposal,
        message: `已提交待确认建议 #${proposal.id}，请在内容库编辑窗口查看 diff 后决定是否应用。`,
      });
    },
  };

  const libraryUpdate: AgentTool<any> = {
    name: "library_update",
    label: "直接更新内容库稿件",
    description:
      "直接写入内容库并生成新版本，保留历史。默认不要用这个工具；除非用户明确要求“直接改、不用确认”，否则对已有稿件的修改请用 library_propose。如传 expectedRevision 且版本不一致会拒绝覆盖。修改正文前先 library_get。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        itemId: { type: "number" },
        expectedRevision: { type: "number" },
        title: { type: "string" },
        angle: { type: "string" },
        body: { type: "string" },
        notes: { type: "string" },
        status: { type: "string", enum: STATUS_VALUES },
        folderId: { type: ["number", "null"] },
        tags: { type: "array", items: { type: "string" } },
        maxChars: {
          type: "number",
          description: "用户要求的正文字数上限；提供时会拒绝超限的正文",
        },
      },
      ["personaId", "itemId"],
    ),
    execute: async (_id, params) => {
      const { personaId, itemId, expectedRevision, maxChars, ...patch } = params;
      const existing = services.library.get(itemId);
      if (!existing || existing.personaId !== personaId)
        throw new Error(`内容不存在或不属于当前画像：${itemId}`);
      if (
        maxChars != null &&
        typeof patch.body === "string" &&
        patch.body.length > Number(maxChars)
      )
        throw new Error(
          `正文当前 ${patch.body.length} 字，超过用户上限 ${maxChars} 字。请压缩后重试；不要提交超限版本。`,
        );
      const item = services.library.update(itemId, patch, {
        expectedRevision,
        source: "agent",
      });
      if (!item) throw new Error(`内容不存在：${itemId}`);
      return text(item);
    },
  };

  const librarySave: AgentTool<any> = {
    name: "library_save",
    label: "把作品加入内容库",
    description:
      "把已采集的对标作品加入指定画像的内容库。重复加入会保留已有稿件、阶段和文件夹，不会覆盖。新作品链接请优先用 content_import。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string", enum: PLATFORM_VALUES },
        postId: { type: "string" },
        title: { type: "string" },
        notes: { type: "string" },
        angle: { type: "string" },
        folderId: { type: "number" },
        tags: { type: "array", items: { type: "string" } },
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
          kind: "inspiration",
          status: "saved",
          title: params.title ?? post?.title ?? "",
          angle: params.angle ?? "",
          body: "",
          notes: params.notes ?? "",
          tags: params.tags ?? [],
          platform: params.platform as Platform,
          postId: params.postId,
          folderId: params.folderId,
          coverUrl: post?.coverUrl ?? "",
        }),
      );
    },
  };

  const folderList: AgentTool<any> = {
    name: "folder_list",
    label: "内容库文件夹",
    description: "列出某个画像的内容库文件夹及每个文件夹的条目数量。",
    parameters: jsonSchema({ personaId: { type: "string" } }, ["personaId"]),
    execute: async (_id, params) =>
      text(services.library.listFolders(params.personaId)),
  };

  const folderCreate: AgentTool<any> = {
    name: "folder_create",
    label: "新建内容库文件夹",
    description: "在某个画像下新建内容库文件夹，用于分组管理。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        name: { type: "string" },
        color: { type: "string" },
      },
      ["personaId", "name"],
    ),
    execute: async (_id, params) =>
      text(
        services.library.createFolder(
          params.personaId,
          params.name,
          params.color ?? "",
        ),
      ),
  };

  const folderDelete: AgentTool<any> = {
    name: "folder_delete",
    label: "删除内容库文件夹",
    description:
      "删除文件夹；里面的内容会移到未分组，不会删除稿件。删除前先确认 folderId。",
    parameters: jsonSchema(
      { personaId: { type: "string" }, folderId: { type: "number" } },
      ["personaId", "folderId"],
    ),
    execute: async (_id, params) => {
      const folder = services.library.getFolder(params.folderId);
      if (!folder || folder.personaId !== params.personaId)
        throw new Error(`文件夹不存在或不属于当前画像：${params.folderId}`);
      services.library.deleteFolder(params.folderId);
      return text({ deleted: folder.id, name: folder.name });
    },
  };

  const contentAnalysis: AgentTool<any> = {
    name: "content_analysis",
    label: "读取转写与拆解",
    description:
      "读取一条已转写内容的全文、SRT、确定性特征和结构拆解。没有转写时返回 null，用 content_transcribe 发起。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string" },
        postId: { type: "string" },
      },
      ["personaId", "platform", "postId"],
    ),
    execute: async (_id, params) => {
      if (
        !services.posts.belongsToPersona(
          params.personaId,
          params.platform as Platform,
          params.postId,
        )
      )
        throw new Error("内容不存在或不属于当前画像");
      return text(
        services.analysis.get(
          params.platform as Platform,
          params.postId,
        ),
      );
    },
  };

  const contentTranscribe: AgentTool<any> = {
    name: "content_transcribe",
    label: "转写并拆解内容",
    description:
      "为一条作品发起 DataX 转写（逐字稿 + SRT + 开头/结构/CTA 特征），返回 jobId。会产生 DataX 费用；用 job_get 查进度，完成后用 content_analysis 读取。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string" },
        postId: { type: "string" },
      },
      ["personaId", "platform", "postId"],
    ),
    execute: async (_id, params) => {
      if (
        !services.posts.belongsToPersona(
          params.personaId,
          params.platform as Platform,
          params.postId,
        )
      )
        throw new Error("内容不存在或不属于当前画像");
      return text(
        services.jobs.create({
          type: "content.transcript",
          personaId: params.personaId,
          payload: {
            personaId: params.personaId,
            platform: params.platform,
            postId: params.postId,
          },
        }),
      );
    },
  };

  const jobList: AgentTool<any> = {
    name: "job_list",
    label: "任务列表",
    description:
      "列出后台任务（采集、对标同步、批量刷新、链接导入）。长任务用任务队列执行，可用 job_get 查询进度和结果。",
    parameters: jsonSchema({
      personaId: { type: "string" },
      status: {
        type: "string",
        enum: ["pending", "running", "done", "failed", "cancelled"],
      },
      limit: { type: "number" },
    }),
    execute: async (_id, params) =>
      text(
        services.jobs.list({
          personaId: params.personaId,
          status: params.status,
          limit: Math.min(Number(params.limit ?? 20), 200),
        }),
      ),
  };

  const jobGet: AgentTool<any> = {
    name: "job_get",
    label: "读取任务",
    description:
      "读取一个后台任务的类型、状态、尝试次数、错误和结果。任务完成前重复调用即可查看进度。",
    parameters: jsonSchema(
      { personaId: { type: "string" }, jobId: { type: "string" } },
      ["jobId"],
    ),
    execute: async (_id, params) => {
      const job = services.jobs.get(params.jobId);
      if (!job) throw new Error(`任务不存在：${params.jobId}`);
      if (params.personaId && job.personaId && job.personaId !== params.personaId)
        throw new Error("任务不属于当前画像");
      return text(job);
    },
  };

  const jobCancel: AgentTool<any> = {
    name: "job_cancel",
    label: "取消任务",
    description: "取消排队或执行中的后台任务；执行中的任务会收到 abort 信号。",
    parameters: jsonSchema(
      { personaId: { type: "string" }, jobId: { type: "string" } },
      ["personaId", "jobId"],
    ),
    execute: async (_id, params) => {
      const job = services.jobs.get(params.jobId);
      if (!job || job.personaId !== params.personaId)
        throw new Error("任务不存在或不属于当前画像");
      if (services.cancelJob) services.cancelJob(params.jobId);
      else services.jobs.cancel(params.jobId);
      return text(services.jobs.get(params.jobId));
    },
  };

  const jobRetry: AgentTool<any> = {
    name: "job_retry",
    label: "重试任务",
    description: "把失败或已取消的后台任务重新放回队列。",
    parameters: jsonSchema(
      { personaId: { type: "string" }, jobId: { type: "string" } },
      ["personaId", "jobId"],
    ),
    execute: async (_id, params) => {
      const job = services.jobs.get(params.jobId);
      if (!job || job.personaId !== params.personaId)
        throw new Error("任务不存在或不属于当前画像");
      if (!["failed", "cancelled"].includes(job.status))
        throw new Error(`只有失败或取消的任务可以重试：${job.status}`);
      return text(services.jobs.retry(params.jobId));
    },
  };

  const jobEnqueueDiscover: AgentTool<any> = {
    name: "job_discover",
    label: "排队采集情报",
    description:
      "把重新采集并生成推荐放到后台执行，返回 jobId。适合长任务；用 job_get 查进度。会产生 DataXAPI 费用。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platforms: {
          type: "array",
          items: { type: "string", enum: PLATFORM_VALUES },
        },
      },
      ["personaId"],
    ),
    execute: async (_id, params) =>
      text(
        services.jobs.create({
          type: "persona.discover",
          personaId: params.personaId,
          payload: {
            personaId: params.personaId,
            platforms: params.platforms,
          },
        }),
      ),
  };

  const jobEnqueueImport: AgentTool<any> = {
    name: "job_import",
    label: "排队导入链接",
    description:
      "把作品/账号链接导入放到后台执行，返回 jobId；可加入内容库、对标或两者。会产生 DataXAPI 费用。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        url: { type: "string" },
        target: { type: "string", enum: ["library", "benchmark", "both"] },
        folderId: { type: "number" },
        folderName: { type: "string" },
        sync: { type: "boolean" },
      },
      ["personaId", "url"],
    ),
    execute: async (_id, params) =>
      text(
        services.jobs.create({
          type: "content.import",
          personaId: params.personaId,
          payload: params,
        }),
      ),
  };

  const insightsSearch: AgentTool<any> = {
    name: "insights_search",
    label: "检索长期记忆",
    description:
      "在某个画像的长期记忆里搜索历史洞察（选题、钩子、结构、发布时间等）。回答复盘和策略问题前调用。",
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
      "把一条有证据的结论写入某个画像的长期记忆，供后续推荐和复盘使用。必须附证据，不要把猜测写成事实。",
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

  const archiveCalls: AgentTool<any> = {
    name: "archive_calls",
    label: "查询 DataXAPI 存档",
    description:
      "查询历史 DataXAPI 调用记录和响应存档。可按能力名或关键词搜索，用于复用已经花钱拿到的数据。",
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
      platform: { type: "string", enum: PLATFORM_VALUES },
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

  const spendToday: AgentTool<any> = {
    name: "spend_today",
    label: "今日 API 花费",
    description: "查看今天 DataXAPI 的总花费和按能力拆分。",
    parameters: jsonSchema({}),
    execute: async () => text(services.archive.spend()),
  };

  const publishOverview: AgentTool<any> = {
    name: "publish_overview",
    label: "发布中控总览（只读）",
    description:
      "只读查看多平台发布中控总览：总期数、各状态任务数、最新各平台自有粉丝总量与最近 5 期播放数据。不执行任何发布或改配置操作。",
    parameters: jsonSchema({}),
    execute: async () => {
      const episodes = services.publishRepo.episodes();
      const taskStates: Record<string, number> = {};
      const recent = episodes.slice(0, 5).map((ep) => {
        const tasks = services.publishRepo.getTasks(ep.id);
        const latest = new Map<string, number>();
        for (const m of services.publishRepo.metricsForEpisode(ep.id, 300)) {
          if (!latest.has(m.platform) && m.views != null)
            latest.set(m.platform, m.views);
        }
        return {
          id: ep.id,
          episode: ep.episode,
          name: ep.name,
          schedule: ep.schedule,
          libraryItemId: ep.libraryItemId,
          totalViews: [...latest.values()].reduce((s, v) => s + v, 0),
          publishedPlatforms: tasks.filter((t) => t.state === "published").length,
          awaitingPlatforms: tasks.filter((t) => t.state === "awaiting_user").length,
        };
      });
      for (const ep of episodes) {
        for (const t of services.publishRepo.getTasks(ep.id)) {
          taskStates[t.state] = (taskStates[t.state] ?? 0) + 1;
        }
      }
      const fansByPlatform: Record<string, { total: number; day: string }> = {};
      for (const row of services.publishRepo.followers({ days: 40 })) {
        if (row.total != null) {
          fansByPlatform[row.platform] = { total: row.total, day: row.day };
        }
      }
      const totalFollowers = Object.values(fansByPlatform).reduce(
        (sum, item) => sum + item.total,
        0,
      );
      return text({
        episodeCount: episodes.length,
        taskStates,
        totalFollowers,
        followers: fansByPlatform,
        recentEpisodes: recent,
      });
    },
  };

  const publishEpisodes: AgentTool<any> = {
    name: "publish_episodes",
    label: "发布期数列表（只读）",
    description:
      "只读列出发布中控里的期数与播放汇总，可选按 personaId 仅查看关联了该画像内容库的期数。",
    parameters: jsonSchema({
      personaId: { type: "string" },
      limit: { type: "number" },
    }),
    execute: async (_id, params) => {
      const limit = Math.min(Math.max(Number(params.limit ?? 15), 1), 50);
      let linkedIds: Set<string> | null = null;
      if (params.personaId) {
        linkedIds = new Set(
          services.library
            .list(String(params.personaId))
            .map((item) => item.episodeId)
            .filter((value): value is string => Boolean(value)),
        );
      }
      const rows = services.publishRepo
        .episodes()
        .filter((ep) => !linkedIds || linkedIds.has(ep.id))
        .slice(0, limit)
        .map((ep) => {
          const tasks = services.publishRepo.getTasks(ep.id);
          const latest = new Map<string, number>();
          for (const m of services.publishRepo.metricsForEpisode(ep.id, 300)) {
            if (!latest.has(m.platform) && m.views != null)
              latest.set(m.platform, m.views);
          }
          return {
            id: ep.id,
            episode: ep.episode,
            name: ep.name,
            schedule: ep.schedule,
            createdAt: ep.createdAt,
            libraryItemId: ep.libraryItemId,
            totalViews: [...latest.values()].reduce((s, v) => s + v, 0),
            tasks: tasks.map((t) => ({
              platform: t.platform,
              state: t.state,
              url: t.url,
            })),
          };
        });
      return text({ items: rows });
    },
  };

  const publishEpisodeGet: AgentTool<any> = {
    name: "publish_episode_get",
    label: "发布期数详情（只读）",
    description:
      "只读查看某一期发布工程的各平台任务状态、链接、最新播放/点赞/评论/收藏/转发指标和最近日志（不含本机路径）。",
    parameters: jsonSchema(
      {
        episodeId: { type: "string" },
      },
      ["episodeId"],
    ),
    execute: async (_id, params) => {
      const ep = services.publishRepo.getEpisode(String(params.episodeId));
      if (!ep) throw new Error(`发布期数不存在：${params.episodeId}`);
      const tasks = services.publishRepo.getTasks(ep.id);
      const latestMetrics: Record<string, unknown> = {};
      for (const m of services.publishRepo.metricsForEpisode(ep.id, 500)) {
        if (!latestMetrics[m.platform]) {
          latestMetrics[m.platform] = {
            day: m.day,
            views: m.views,
            likes: m.likes,
            comments: m.comments,
            favorites: m.favorites,
            shares: m.shares,
          };
        }
      }
      const logs = services.publishRepo.recentLogs(ep.id, 20);
      return text({
        episode: {
          id: ep.id,
          episode: ep.episode,
          name: ep.name,
          schedule: ep.schedule,
          createdAt: ep.createdAt,
          libraryItemId: ep.libraryItemId,
        },
        tasks: tasks.map((t) => ({
          platform: t.platform,
          state: t.state,
          detail: t.detail,
          url: t.url,
          publishedAt: t.publishedAt,
          publishedTitle: t.publishedTitle,
        })),
        latestMetrics,
        recentLogs: logs,
      });
    },
  };

  const publishAccountWorks: AgentTool<any> = {
    name: "publish_account_works",
    label: "自有账号历史作品（只读）",
    description:
      "只读查询已同步的自有账号历史作品数据（支持 B站/含多账号、抖音、小红书），可按平台、关键词过滤并按时间或播放量排序，用于复盘历史表现与给出创作建议。",
    parameters: jsonSchema({
      platform: {
        type: "string",
        description: "可选平台或账号标识，如 bilibili、bilibili@小号、douyin、xhs",
      },
      query: { type: "string", description: "可选标题关键词过滤" },
      sort: {
        type: "string",
        enum: ["recent", "views"],
        description: "排序方式：recent（默认，最新发布）或 views（播放量降序）",
      },
      limit: { type: "number", description: "返回条数，默认 25，最大 100" },
    }),
    execute: async (_id, params) => {
      const limit = Math.min(Math.max(Number(params.limit ?? 25), 1), 100);
      const q =
        typeof params.query === "string"
          ? params.query.trim().toLowerCase()
          : "";
      const rawPlatform =
        typeof params.platform === "string" && params.platform.trim()
          ? params.platform.trim()
          : undefined;
      let rows = services.publishRepo
        .accountVideos({ platform: rawPlatform, limit: 500 })
        .filter((item) => item.active);
      if (q) {
        rows = rows.filter((item) => item.title.toLowerCase().includes(q));
      }
      if (params.sort === "views") {
        rows = [...rows].sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
      }
      const totalViews = rows.reduce((sum, item) => sum + (item.views ?? 0), 0);
      return text({
        totalMatched: rows.length,
        totalViews,
        items: rows.slice(0, limit).map((item) => ({
          id: `${item.platform}:${item.id}`,
          platform: item.platform,
          videoId: item.id,
          title: item.title,
          url: item.url,
          publishedAt: item.publishedAt,
          views: item.views,
          likes: item.likes,
          comments: item.comments,
          favorites: item.favorites,
          shares: item.shares,
          collectedAt: item.collectedAt,
        })),
      });
    },
  };

  return [
    personaList,
    personaContext,
    accountList,
    benchmarkList,
    benchmarkAdd,
    benchmarkSync,
    postsList,
    contentGet,
    contentImport,
    recommendationsList,
    discoverRun,
    libraryList,
    libraryGet,
    libraryCreate,
    libraryPropose,
    libraryUpdate,
    librarySave,
    folderList,
    folderCreate,
    folderDelete,
    contentAnalysis,
    contentTranscribe,
    jobList,
    jobGet,
    jobCancel,
    jobRetry,
    jobEnqueueDiscover,
    jobEnqueueImport,
    insightsSearch,
    insightWrite,
    archiveCalls,
    archiveMedia,
    spendToday,
    publishOverview,
    publishEpisodes,
    publishEpisodeGet,
    publishAccountWorks,
    ...createExtendedAgentTools(services, emit),
  ];
}
