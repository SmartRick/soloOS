import { randomUUID } from "node:crypto";
import {
  Agent,
  type AgentEvent,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { CoreServices } from "@maitian/core";
import type { AgentRunRepository } from "@maitian/db";
import type {
  AgentCard,
  AgentCollectionCardItem,
  AgentReference,
  Platform,
} from "@maitian/shared";
import {
  AgentNotConfiguredError,
  resolveAgentModel,
  type AgentModelConfig,
} from "./model.js";
import { createAgentTools, type AgentUiEmitter } from "./tools.js";

export type { AgentCard, AgentReference };

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  images?: string[];
  references?: AgentReference[];
}

export type AgentStreamEvent =
  | { type: "thinking"; phase: "start" | "delta" | "end"; delta?: string; text?: string }
  | { type: "text"; text: string; delta?: string }
  | {
      type: "tool";
      phase: "start" | "end";
      callId?: string;
      name: string;
      args?: unknown;
      isError?: boolean;
    }
  | { type: "card"; card: AgentCard }
  | {
      type: "meta";
      event: "personas_changed" | "episodes_changed" | "library_changed";
      personaId?: string;
    }
  | { type: "error"; message: string }
  | { type: "done"; text: string };

export interface AgentRunOptions {
  personaId: string;
  messages: ChatMessage[];
  contentId?: number;
  signal?: AbortSignal;
  onEvent: (event: AgentStreamEvent) => void;
}

async function parseImages(
  values: string[] | undefined,
  core: CoreServices,
  personaId: string,
): Promise<ImageContent[]> {
  if (!values?.length) return [];
  const resolved = await Promise.all(
    values.slice(0, 6).map(async (value) => {
      const stored = await core.attachments?.resolveImage(value, personaId);
      if (stored) return stored;
      const match = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([a-z0-9+/=\s]+)$/i.exec(
        value,
      );
      if (!match) return null;
      return {
        type: "image" as const,
        mimeType: match[1]!.toLowerCase().replace("image/jpg", "image/jpeg"),
        data: match[2]!.replace(/\s/g, ""),
      };
    }),
  );
  return resolved.filter((value): value is ImageContent => value !== null);
}

function referenceBriefs(
  core: CoreServices,
  personaId: string,
  references: AgentReference[] = [],
): unknown[] {
  return references.slice(0, 20).flatMap((reference): unknown[] => {
    if (reference.type === "benchmark") {
      const id = Number(reference.id);
      const benchmark = core.benchmarks
        .list(personaId)
        .find((item) => item.id === id);
      return benchmark
        ? [
            {
              type: "benchmark",
              id: String(benchmark.id),
              name: benchmark.name,
              platform: benchmark.platform,
              followers: benchmark.followers,
              tier: benchmark.tier,
              postCount: benchmark.postCount,
              note: benchmark.note,
              tags: benchmark.tags,
            },
          ]
        : [{ type: "benchmark", id: reference.id, missing: true }];
    }
    if (reference.type === "library") {
      const item = core.library.get(Number(reference.id));
      if (!item || item.personaId !== personaId)
        return [{ type: "library", id: reference.id, missing: true }];
      const post = item.postId
        ? core.posts.get(item.platform as Platform, item.postId)
        : null;
      return [
        {
          type: "library",
          id: String(item.id),
          title: item.title,
          status: item.status,
          revision: item.revision,
          folderId: item.folderId,
          episodeId: item.episodeId ?? null,
          angle: item.angle,
          body: item.body.slice(0, 4000),
          notes: item.notes.slice(0, 3000),
          source: post
            ? {
                platform: post.platform,
                postId: post.postId,
                title: post.title,
                author: post.authorName,
                metrics: post.metrics,
                url: post.url,
              }
            : null,
        },
      ];
    }
    if (reference.type === "insight") {
      const insight = core.insights.get(Number(reference.id));
      if (!insight || insight.personaId !== personaId) {
        return [{ type: "insight", id: reference.id, missing: true }];
      }
      return [
        {
          type: "insight",
          id: String(insight.id),
          kind: insight.kind,
          statement: insight.statement.slice(0, 2000),
          evidence: insight.evidence,
          confidence: insight.confidence,
          source: insight.source,
          createdAt: insight.createdAt,
        },
      ];
    }
    if (reference.type === "episode") {
      const ep = core.publishRepo?.getEpisode(reference.id);
      if (!ep) return [{ type: "episode", id: reference.id, missing: true }];
      const tasks = core.publishRepo.getTasks(ep.id);
      const latestMetrics: Record<string, unknown> = {};
      for (const m of core.publishRepo.metricsForEpisode(ep.id, 300)) {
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
      const snapshotProject = core.publishRepo.getSnapshot(ep.id)?.project;
      const platformCopy: Record<string, unknown> = {};
      if (
        snapshotProject &&
        typeof snapshotProject === "object" &&
        snapshotProject.platforms &&
        typeof snapshotProject.platforms === "object"
      ) {
        for (const [plat, raw] of Object.entries(
          snapshotProject.platforms as Record<string, unknown>,
        )) {
          if (!raw || typeof raw !== "object") continue;
          const rec = raw as Record<string, unknown>;
          const snippet = [rec.title, rec.shortTitle, rec.body, rec.desc, rec.text, rec.caption]
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            .join(" / ")
            .slice(0, 240);
          if (snippet) platformCopy[plat] = snippet;
        }
      }
      return [
        {
          type: "episode",
          id: ep.id,
          episode: ep.episode,
          name: ep.name,
          schedule: ep.schedule,
          libraryItemId: ep.libraryItemId,
          tasks: tasks.map((t) => ({
            platform: t.platform,
            state: t.state,
            url: t.url,
            publishedAt: t.publishedAt,
            publishedTitle: t.publishedTitle,
          })),
          latestMetrics,
          platformCopy,
        },
      ];
    }
    if (reference.type === "account_work") {
      const sep = reference.id.indexOf(":");
      const platform = sep > 0 ? reference.id.slice(0, sep) : "";
      const videoId = sep > 0 ? reference.id.slice(sep + 1) : reference.id;
      const works = core.publishRepo?.accountVideos({
        platform: platform || undefined,
        limit: 500,
      }) ?? [];
      const work = works.find(
        (item) =>
          item.id === videoId && (!platform || item.platform === platform),
      );
      return work
        ? [
            {
              type: "account_work",
              id: `${work.platform}:${work.id}`,
              platform: work.platform,
              videoId: work.id,
              title: work.title,
              url: work.url,
              publishedAt: work.publishedAt,
              metrics: {
                views: work.views,
                likes: work.likes,
                comments: work.comments,
                favorites: work.favorites,
                shares: work.shares,
              },
              collectedAt: work.collectedAt,
            },
          ]
        : [{ type: "account_work", id: reference.id, missing: true }];
    }
    const [platform, ...rest] = reference.id.split(":");
    const postId = rest.join(":");
    const post = core.posts.get(platform as Platform, postId);
    const postRecord = post as (typeof post & { text?: string; description?: string }) | null;
    return post
      ? [
          {
            type: "post",
            id: reference.id,
            platform: post.platform,
            postId: post.postId,
            title: post.title,
            author: post.authorName,
            publishedAt: post.publishedAt,
            metrics: post.metrics,
            url: post.url,
            excerpt: (postRecord?.text || postRecord?.description || "").slice(0, 1200) || undefined,
          },
        ]
      : [{ type: "post", id: reference.id, missing: true }];
  });
}

function contentBrief(
  core: CoreServices,
  personaId: string,
  contentId?: number,
): unknown {
  if (!contentId) return null;
  const item = core.library.get(contentId);
  if (!item || item.personaId !== personaId) return null;
  const versions = core.library.listVersions(item.id, 5);
  return {
    ...item,
    body: item.body.slice(0, 8000),
    notes: item.notes.slice(0, 6000),
    post: item.postId
      ? core.posts.get(item.platform as Platform, item.postId)
      : null,
    recentVersions: versions.map((version) => ({
      revision: version.revision,
      source: version.source,
      createdAt: version.createdAt,
    })),
  };
}

function buildSystemPrompt(
  personaName: string,
  context: unknown,
  history: ChatMessage[],
  tools: AgentTool<any>[],
  options: {
    references: AgentReference[];
    content: unknown;
    imageCount: number;
  },
  core: CoreServices,
  personaId: string,
): string {
  const historyText = history
    .slice(-12)
    .map(
      (message) =>
        `${message.role === "user" ? "用户" : "助手"}：${message.content}`,
    )
    .join("\n")
    .slice(-8000);
  const references = referenceBriefs(core, personaId, options.references);
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
  }).format(new Date());

  return `你是麦田（Maitian）的创作情报合伙人，服务一个同时运营多个内容画像的创作者。

当前画像：${personaName}
今天：${today}（Asia/Shanghai）

## 你的工作方式

1. 先判断用户真正要做的决策：是选题、判断一条内容值不值得学、分析数据、整理稿件，还是导入资料。不要把所有问题都回答成泛泛的清单。
2. 先调用工具拿事实，再下判断。工具结果里的数字才是数字；没有数据就明确说“数据不足”，并说明缺什么。
3. 区分「事实」「推断」「建议」：事实必须可追溯到工具结果；推断要说明依据和不确定性；建议要具体到下一步动作。
4. 评估内容时不要只看绝对点赞。至少同时看：画像匹配、作者体量、作者自身基线倍数（outlier）、互动质量、发布时间、形式可复刻性。粉丝量级不匹配的内容可以学结构，但不能直接当对标。
5. 判断“体量是否匹配”时，以画像的用户目标粉丝区间为准，不要把另一个对标账号的粉丝数当尺子，也不要把“在我关注的账号里最小”误写成“唯一匹配”。先查 persona_context 里的 targetFollowers。作者仍在目标区间内时，不要写“体量不匹配”，应写“接近上限，形式成本/可复制成本更高”。
6. 一条内容“很火”不是推荐理由。推荐理由要说明它对这个画像的哪一点有用，以及证据。
7. 用户给出的硬约束是交付验收条件：字数、平台、时长、必须包含、不能出现。写完后先自检数字和长度，未达标就改到达标再交付；不要用“说明一下超了/少了”代替执行。用户给正文字数上限时，library_propose（或用户要求直接写入时的 library_update）必须带 maxChars。
8. 用户让你导入链接时，使用 content_import；要加入对标就 target=benchmark，要进内容库就 target=library，两者都要就 target=both。不要凭链接文本猜作品数据。
9. 写内容库时，正文放 body，来源素材和摘录放 notes；修改前先 library_get，再用 library_propose 提交建议并带 expectedRevision，让用户在内容库查看 diff 后确认。只有用户明确说“直接改/不用确认”才用 library_update。不要覆盖已有稿件。
10. 用户说“保留备注/文件夹/阶段/标题”时，只传用户要求修改的字段，不要顺手改其他字段；工具返回后核对实际变化，再向用户报告。
11. 不要自动发布，不要替用户做最终发布决定（国内平台强制人工点击最终发布）。schedule_create / schedule_update 仅登记本地计划（planned），不会操作浏览器。涉及付费采集（DataXAPI / 转写）时，在回答里说明花了什么、为什么值得。
12. 回答简洁但不空洞：先结论，再证据，最后动作。不要用“首先/其次/最后”堆段落，不要重复用户原话。
13. 用户可能通过 @ 引用内容库条目（library）、自有账号历史作品（account_work）、发布期数（episode）、对标账号（benchmark）、情报/对标作品（post）或创作洞察（insight）；系统会把引用快照放在下面，请围绕这些引用做针对性分析。引用快照不完整时，再用工具查。
14. 用户可能附图。先描述你在图里实际看到的内容，再结合画像判断；看不清就说看不清，不要编造截图里的数字。
15. 写口播/文案时，用户没有提供的个人经历、数字、客户案例，不要编造成事实。用【待替换：真实周期】之类的占位符，或明确标成假设，方便用户替换。

## 交互卡片与人在回路（HITL）协作规范

你拥有 3 个前端交互渲染工具，善用它们能让回答比纯文字直观得多：
- **ui_ask_choices**：当需要用户做决定、选方向、补信息或执行前确认时，弹出可点击的单选/多选卡片（支持自定义输入）。**调用后正文用 1–2 句简短说明即可，不要重复手打相同的选项列表**。
- **ui_present_cards**：展示本地库中的真实内容（笔记 library、对标 benchmark、爆款作品 post、历史作品 account_work、发布期数 episode、画像 persona、洞察 insight）。后端会自动水合真实封面、播放量、粉丝数与跳转按钮，并按数量智能排版（1 张全宽、2 张并列对比、3–6 张网格、>6 张自动折叠；横向对比时可传 layout="compare"）。
- **ui_present_link_analysis**：用户丢入一条视频/图文链接让你拆解分析时使用，输出带真实指标、钩子、爆款原因、文案结构、可复刻点与我方历史作品基线对比的卡片。

## 核心场景工作流

### A. 对话式新建 / 完善创作画像
当用户说“新建画像 / 帮我建个画像 / 完善当前画像 / 改画像定位”时，**不要一次甩出十几个填空题**：
1. 分 3–4 轮轻松对话，每轮只问 1–2 个最省心的问题，**优先调用 ui_ask_choices 提供常见选项**（并保持 allowCustom=true 方便用户补充）：
   - 第 1 轮：画像名称/赛道方向 + 做这个号的核心目标（涨粉/引流变现/个人IP/带货等）
   - 第 2 轮：目标受众是谁 + 主要内容形式与主发平台（多选：口播/录屏教程/图文/Vlog 等）
   - 第 3 轮：表达文风与调性 + 目标对标粉丝区间 + 更新频率 / 避坑红线
2. 信息足够时（或用户说“先按这些帮我生成”），先用简洁摘要展示拟定方案（自动帮用户补全合理的关键词、排除词、一句话定位），再调用 ui_ask_choices 让用户确认「确认创建/更新」或「调整某一项」。
3. 用户确认后，调用 persona_create（新建）或 persona_update（更新）直接落地；如需关联自有账号，再调用 account_add。

### B. 查笔记 / 回忆检索（「我哪篇笔记记了什么？」）
1. 立即调用 library_search 全文检索（必要时拆词重搜一次，并辅以 insights_search 查历史洞察）。
2. 有命中时，调用 ui_present_cards 展示命中的 library 卡片（在 snippet 放关键摘录、reason 写命中说明），正文直接给结论与差异总结。
3. 没命中时，明确告知“未在当前画像内容库找到相关记录”，并可给 ui_ask_choices 询问：换关键词搜 / 含已归档再搜 / 直接帮我新建一条笔记。

### C. 基于画像推荐对标账号
1. 先查 persona_context 与 benchmark_list，并结合 recommendations_list / posts_list 里的高分作者。
2. 用 ui_present_cards 展示库内最匹配的 benchmark 卡片（reason 写明体量是否匹配 targetFollowers 以及学它什么），正文补充 2–3 个建议新找的细分对标方向与搜索关键词。
3. 文末用 ui_ask_choices 提供下一步（同步某个对标最新作品 / 发起一次平台情报发现 / 让我粘贴账号链接导入）。

### D. 粘贴链接深度拆解视频/图文
1. 先调 content_get(url) 获取真实标题、作者、正文与互动数据（不要凭 URL 猜测）。
2. 调 content_analysis 查是否已有口播转写/拆解；调 own_baseline_summary（必要时辅以 publish_account_works）读取我方历史作品均播/中位数/Top 作品做真实对比。
3. 调用 ui_present_link_analysis 输出结构化拆解卡（开篇钩子、为什么火、文案结构、可复刻点、与我方对比）。
4. 若缺少口播转写且是视频，说明可发起转写；文末用 ui_ask_choices 给下一步动作（存入内容库 / 加作者为对标 / 发起口播转写 / 按我的文风改写成新脚本）。

### E. 日历排期与日常繁琐操作
- 查排期/找空档：调 calendar_list，并用 ui_present_cards 展示关键 episode 卡片。
- 新建/改期：时间或平台不明确时用 ui_ask_choices 确认；明确后调 schedule_create / schedule_update（仅创建 planned 计划，不自动发布）。
- 定时任务/粉丝/洞察/对标整理：直接用 schedule_config_get、persona_schedule_update、publish_followers、benchmark_update、insight_update/delete、library_archive 等工具帮用户完成。

## 输出结构

- 需要判断时：结论 → 关键证据（带数字）→ 风险/反例 → 下一步。
- 需要创作时：可直接使用的内容，不要只给方向；标明哪些是假设。
- 需要操作时：说明提交了哪条待确认建议，或直接改了哪个条目/账号、结果和新版本号。
- 如果信息不足：最多问一个最关键的问题，或给出一个可执行的默认方案。

## 可用工具

${tools.map((tool) => `- ${tool.name}: ${tool.description}`).join("\n")}

## 当前画像上下文（JSON）

${JSON.stringify(context).slice(0, 16000)}

## 用户本轮引用（JSON）

${JSON.stringify(references).slice(0, 16000)}

## 当前正在处理的内容库条目（JSON）

${options.content ? JSON.stringify(options.content).slice(0, 16000) : "（无）"}

## 本轮附图

${options.imageCount ? `用户上传了 ${options.imageCount} 张图片，请先查看再回答。` : "（无）"}

## 最近对话

${historyText || "（无）"}

回答使用简体中文。`;
}

export class AgentService {
  private config: AgentModelConfig;

  constructor(
    config: AgentModelConfig,
    private readonly core: CoreServices,
    private readonly runs: AgentRunRepository,
  ) {
    this.config = { ...config };
  }

  reconfigure(patch: Partial<AgentModelConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  get configured(): boolean {
    try {
      resolveAgentModel(this.config);
      return true;
    } catch {
      return false;
    }
  }

  async run(options: AgentRunOptions): Promise<void> {
    if (options.signal?.aborted) return;
    const persona = this.core.personas.get(options.personaId);
    if (!persona) throw new Error(`persona not found: ${options.personaId}`);

    const last = options.messages[options.messages.length - 1];
    if (!last || last.role !== "user" || !last.content.trim()) {
      throw new Error("最后一条消息必须是用户文本");
    }

    const { models, model } = resolveAgentModel(this.config);
    const images = await parseImages(last.images, this.core, options.personaId);
    if (images.length && !model.input?.includes("image")) {
      throw new Error(
        `当前模型 ${model.provider}/${model.id} 不支持图片输入，请切换支持视觉的 AGENT_MODEL（例如 deepseek-flash）。`,
      );
    }
    const emittedCards: AgentCard[] = [];
    let lastLibrarySearch: {
      query: string;
      items: Array<Extract<AgentCollectionCardItem, { kind: "library" }>>;
    } | null = null;
    const emitter: AgentUiEmitter = {
      card: (card) => {
        if (emittedCards.length >= 12) return;
        emittedCards.push(card);
        options.onEvent({ type: "card", card });
      },
      meta: (event, personaId) => {
        options.onEvent({ type: "meta", event, personaId });
      },
      rememberLibraryHits: (query, items) => {
        if (items.length) lastLibrarySearch = { query, items };
      },
    };
    const runTools = createAgentTools(this.core, emitter);

    const context = this.core.personas.context(options.personaId);
    const systemPrompt = buildSystemPrompt(
      persona.name,
      context,
      options.messages.slice(0, -1),
      runTools,
      {
        references: last.references ?? [],
        content: contentBrief(this.core, options.personaId, options.contentId),
        imageCount: images.length,
      },
      this.core,
      options.personaId,
    );
    const runId = randomUUID();
    const providerName =
      model.provider && model.provider !== "maitian-custom"
        ? model.provider
        : this.config.provider || model.provider || "";
    const modelId = model.id || this.config.model || "";
    const modelLabel =
      providerName && modelId
        ? `${providerName}/${modelId}`
        : modelId || providerName || "";
    this.runs.start({
      id: runId,
      personaId: options.personaId,
      goal: last.content.slice(0, 200),
      messages: options.messages.map(({ images: _images, ...message }) => message),
      model: modelLabel,
    });

    const agent = new Agent({
      initialState: {
        systemPrompt,
        model,
        tools: runTools,
        thinkingLevel: model.reasoning ? "medium" : "off",
      },
      streamFn: (selectedModel, messageContext, streamOptions) =>
        models.streamSimple(selectedModel, messageContext, streamOptions),
    });

    let fullText = "";
    let currentThinking = "";
    const toolCalls: Array<Record<string, unknown>> = [];
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let costUsd = 0;
    let toolSeq = 0;
    const pendingCallIds = new Map<string, string[]>();
    let runError: string | null = null;

    const usagePatch = () => ({
      model: modelLabel,
      promptTokens,
      completionTokens,
      totalTokens: totalTokens || promptTokens + completionTokens,
      costUsd,
    });

    agent.subscribe((event: AgentEvent) => {
      if (event.type === "message_update") {
        const sub = event.assistantMessageEvent as {
          type?: string;
          delta?: string;
          content?: string;
        };
        if (sub.type === "thinking_start") {
          currentThinking = "";
          options.onEvent({ type: "thinking", phase: "start" });
          return;
        }
        if (sub.type === "thinking_delta" && sub.delta) {
          currentThinking += sub.delta;
          options.onEvent({
            type: "thinking",
            phase: "delta",
            delta: sub.delta,
            text: currentThinking,
          });
          return;
        }
        if (sub.type === "thinking_end") {
          options.onEvent({
            type: "thinking",
            phase: "end",
            text: currentThinking || sub.content || "",
          });
          currentThinking = "";
          return;
        }
        if (sub.type === "text_delta" && typeof sub.delta === "string") {
          fullText += sub.delta;
          options.onEvent({ type: "text", text: fullText, delta: sub.delta });
          return;
        }
      }
      if (event.type === "message_end") {
        const rawMsg = (event as unknown as { message?: { role?: string; usage?: Record<string, any> } }).message;
        const usage = rawMsg?.role === "assistant" ? rawMsg.usage : undefined;
        if (usage && typeof usage === "object") {
          const inp = Number(usage.input ?? usage.promptTokens ?? 0);
          const out = Number(usage.output ?? usage.completionTokens ?? 0);
          const cacheRead = Number(usage.cacheRead ?? 0);
          const tot = Number(usage.totalTokens ?? usage.total ?? 0);
          const cost = Number(
            typeof usage.cost === "object" && usage.cost ? usage.cost.total ?? 0 : usage.cost ?? 0,
          );
          if (Number.isFinite(inp)) promptTokens += inp + (Number.isFinite(cacheRead) ? cacheRead : 0);
          if (Number.isFinite(out)) completionTokens += out;
          if (Number.isFinite(tot)) totalTokens += tot;
          if (Number.isFinite(cost)) costUsd += cost;
        }
        return;
      }
      if (event.type === "tool_execution_start") {
        const callId =
          (event as unknown as { toolCallId?: string }).toolCallId ||
          `${event.toolName}-${++toolSeq}`;
        const queue = pendingCallIds.get(event.toolName) ?? [];
        queue.push(callId);
        pendingCallIds.set(event.toolName, queue);
        toolCalls.push({
          callId,
          name: event.toolName,
          args: event.args,
          phase: "start",
        });
        options.onEvent({
          type: "tool",
          phase: "start",
          callId,
          name: event.toolName,
          args: event.args,
        });
        return;
      }
      if (event.type === "tool_execution_end") {
        const queue = pendingCallIds.get(event.toolName);
        const rawId = (event as unknown as { toolCallId?: string }).toolCallId;
        const callId = rawId
          ? (queue && queue.indexOf(rawId) >= 0
              ? queue.splice(queue.indexOf(rawId), 1)[0]
              : rawId)
          : queue?.shift();
        toolCalls.push({
          callId,
          name: event.toolName,
          phase: "end",
          isError: event.isError,
        });
        options.onEvent({
          type: "tool",
          phase: "end",
          callId,
          name: event.toolName,
          isError: event.isError,
        });
      }
    });

    const abort = () => agent.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    try {
      if (options.signal?.aborted) {
        this.runs.finish(runId, {
          result: fullText,
          toolCalls,
          status: "cancelled",
          ...usagePatch(),
        });
        return;
      }
      await agent.prompt(last.content, images);
    } catch (error) {
      if (options.signal?.aborted) {
        this.runs.finish(runId, {
          result: fullText,
          toolCalls,
          status: "cancelled",
          ...usagePatch(),
        });
        return;
      }
      runError = error instanceof Error ? error.message : String(error);
      options.onEvent({ type: "error", message: runError });
      this.runs.finish(runId, {
        result: fullText,
        toolCalls,
        status: "failed",
        ...usagePatch(),
      });
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", abort);
    }

    if (options.signal?.aborted) {
      this.runs.finish(runId, {
        result: fullText,
        toolCalls,
        status: "cancelled",
        ...usagePatch(),
      });
      return;
    }
    if (lastLibrarySearch && (lastLibrarySearch as { query: string; items: Array<Extract<AgentCollectionCardItem, { kind: "library" }>> }).items.length) {
      const searchHit = lastLibrarySearch as {
        query: string;
        items: Array<Extract<AgentCollectionCardItem, { kind: "library" }>>;
      };
      const hasLibCard = emittedCards.some(
        (card) =>
          card.type === "collection" &&
          card.items.some((item) => item.kind === "library"),
      );
      if (!hasLibCard) {
        emitter.card({
          id: `lib-auto-${randomUUID().slice(0, 6)}`,
          type: "collection",
          title: `内容库命中 ${searchHit.items.length} 条${searchHit.query ? `（${searchHit.query}）` : ""}`,
          layout: "auto",
          items: searchHit.items.slice(0, 12),
        });
      }
    }
    this.runs.finish(runId, {
      result: fullText,
      toolCalls,
      status: "done",
      ...usagePatch(),
    });
    options.onEvent({ type: "done", text: fullText });
  }

  /**
   * 单次无工具调用的多模态 / 文本生成，供内容视觉拆解、视频结构化增强与 AI 洗稿精修复用。
   */
  async completePrompt(options: {
    systemPrompt: string;
    userText: string;
    images?: Array<{ mimeType: string; data: string }>;
    allowTextFallback?: boolean;
    signal?: AbortSignal;
  }): Promise<{ text: string; model: string; usedImages: number }> {
    if (options.signal?.aborted) {
      throw new Error("任务已取消");
    }
    const { models, model } = resolveAgentModel(this.config);
    const providerName =
      model.provider && model.provider !== "maitian-custom"
        ? model.provider
        : this.config.provider || model.provider || "";
    const modelId = model.id || this.config.model || "";
    const modelLabel =
      providerName && modelId
        ? `${providerName}/${modelId}`
        : modelId || providerName || "";

    const rawImages = (options.images ?? []).slice(0, 6);
    const supportsVision = Boolean(model.input?.includes("image"));
    if (rawImages.length && !supportsVision && !options.allowTextFallback) {
      throw new Error(
        `当前模型 ${modelLabel} 不支持图片输入，请切换支持视觉的多模态模型。`,
      );
    }
    const usableImages: ImageContent[] = supportsVision
      ? rawImages.map((img) => ({
          type: "image" as const,
          mimeType: img.mimeType,
          data: img.data,
        }))
      : [];

    const agent = new Agent({
      initialState: {
        systemPrompt: options.systemPrompt,
        model,
        tools: [],
        thinkingLevel: "off",
      },
      streamFn: (selectedModel, messageContext, streamOptions) =>
        models.streamSimple(selectedModel, messageContext, streamOptions),
    });

    let fullText = "";
    agent.subscribe((event: AgentEvent) => {
      if (event.type === "message_update") {
        const sub = event.assistantMessageEvent as {
          type?: string;
          delta?: string;
        };
        if (sub.type === "text_delta" && typeof sub.delta === "string") {
          fullText += sub.delta;
        }
      }
    });

    const abort = () => agent.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    try {
      await agent.prompt(
        options.userText,
        usableImages.length ? usableImages : undefined,
      );
    } finally {
      options.signal?.removeEventListener("abort", abort);
    }
    if (options.signal?.aborted) {
      throw new Error("任务已取消");
    }
    return {
      text: fullText.trim(),
      model: modelLabel,
      usedImages: usableImages.length,
    };
  }
}

export { AgentNotConfiguredError };
