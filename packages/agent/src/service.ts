import { randomUUID } from "node:crypto";
import {
  Agent,
  type AgentEvent,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { CoreServices } from "@maitian/core";
import type { AgentRunRepository } from "@maitian/db";
import type { Platform } from "@maitian/shared";
import {
  AgentNotConfiguredError,
  resolveAgentModel,
  type AgentModelConfig,
} from "./model.js";
import { createAgentTools } from "./tools.js";

export interface AgentReference {
  type: "benchmark" | "library" | "post";
  id: string;
  label?: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  images?: string[];
  references?: AgentReference[];
}

export type AgentStreamEvent =
  | { type: "text"; text: string }
  | {
      type: "tool";
      phase: "start" | "end";
      name: string;
      args?: unknown;
      isError?: boolean;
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
): Promise<ImageContent[]> {
  if (!values?.length) return [];
  const resolved = await Promise.all(
    values.slice(0, 6).map(async (value) => {
      const stored = await core.attachments?.resolveImage(value);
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
    const [platform, ...rest] = reference.id.split(":");
    const postId = rest.join(":");
    const post = core.posts.get(platform as Platform, postId);
    return post
      ? [
          {
            type: "post",
            id: reference.id,
            platform: post.platform,
            postId: post.postId,
            title: post.title,
            author: post.authorName,
            metrics: post.metrics,
            url: post.url,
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
11. 不要自动发布，不要替用户做最终发布决定。涉及付费采集时，在回答里说明花了什么、为什么值得。
12. 回答简洁但不空洞：先结论，再证据，最后动作。不要用“首先/其次/最后”堆段落，不要重复用户原话。
13. 用户可能引用 @对标账号 或 @内容库条目；系统会把引用快照放在下面。引用快照不完整时，再用工具查。
14. 用户可能附图。先描述你在图里实际看到的内容，再结合画像判断；看不清就说看不清，不要编造截图里的数字。
15. 写口播/文案时，用户没有提供的个人经历、数字、客户案例，不要编造成事实。用【待替换：真实周期】之类的占位符，或明确标成假设，方便用户替换。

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

${JSON.stringify(references).slice(0, 12000)}

## 当前正在处理的内容库条目（JSON）

${options.content ? JSON.stringify(options.content).slice(0, 16000) : "（无）"}

## 本轮附图

${options.imageCount ? `用户上传了 ${options.imageCount} 张图片，请先查看再回答。` : "（无）"}

## 最近对话

${historyText || "（无）"}

回答使用简体中文。`;
}

export class AgentService {
  private readonly tools: AgentTool<any>[];

  constructor(
    private readonly config: AgentModelConfig,
    private readonly core: CoreServices,
    private readonly runs: AgentRunRepository,
  ) {
    this.tools = createAgentTools(core);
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
    const images = await parseImages(last.images, this.core);
    if (images.length && !model.input?.includes("image")) {
      throw new Error(
        `当前模型 ${model.provider}/${model.id} 不支持图片输入，请切换支持视觉的 AGENT_MODEL（例如 deepseek-flash）。`,
      );
    }
    const context = this.core.personas.context(options.personaId);
    const systemPrompt = buildSystemPrompt(
      persona.name,
      context,
      options.messages.slice(0, -1),
      this.tools,
      {
        references: last.references ?? [],
        content: contentBrief(this.core, options.personaId, options.contentId),
        imageCount: images.length,
      },
      this.core,
      options.personaId,
    );
    const runId = randomUUID();
    this.runs.start({
      id: runId,
      personaId: options.personaId,
      goal: last.content.slice(0, 200),
      messages: options.messages.map(({ images: _images, ...message }) => message),
    });

    const agent = new Agent({
      initialState: {
        systemPrompt,
        model,
        tools: this.tools,
        thinkingLevel: "off",
      },
      streamFn: (selectedModel, messageContext, streamOptions) =>
        models.streamSimple(selectedModel, messageContext, streamOptions),
    });

    let fullText = "";
    const toolCalls: Array<Record<string, unknown>> = [];
    let runError: string | null = null;

    agent.subscribe((event: AgentEvent) => {
      if (
        event.type === "message_update" &&
        event.assistantMessageEvent.type === "text_delta"
      ) {
        fullText += event.assistantMessageEvent.delta;
        options.onEvent({ type: "text", text: fullText });
        return;
      }
      if (event.type === "tool_execution_start") {
        toolCalls.push({
          name: event.toolName,
          args: event.args,
          phase: "start",
        });
        options.onEvent({
          type: "tool",
          phase: "start",
          name: event.toolName,
          args: event.args,
        });
        return;
      }
      if (event.type === "tool_execution_end") {
        toolCalls.push({
          name: event.toolName,
          phase: "end",
          isError: event.isError,
        });
        options.onEvent({
          type: "tool",
          phase: "end",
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
        });
        return;
      }
      runError = error instanceof Error ? error.message : String(error);
      options.onEvent({ type: "error", message: runError });
      this.runs.finish(runId, {
        result: fullText,
        toolCalls,
        status: "failed",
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
      });
      return;
    }
    this.runs.finish(runId, { result: fullText, toolCalls, status: "done" });
    options.onEvent({ type: "done", text: fullText });
  }
}

export { AgentNotConfiguredError };
