import { randomUUID } from "node:crypto";
import {
  Agent,
  type AgentEvent,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import type { CoreServices } from "@maitian/core";
import type { AgentRunRepository } from "@maitian/db";
import {
  AgentNotConfiguredError,
  resolveAgentModel,
  type AgentModelConfig,
} from "./model.js";
import { createAgentTools } from "./tools.js";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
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
  signal?: AbortSignal;
  onEvent: (event: AgentStreamEvent) => void;
}

function buildSystemPrompt(
  personaName: string,
  context: unknown,
  history: ChatMessage[],
  tools: AgentTool<any>[],
): string {
  const historyText = history
    .slice(-12)
    .map(
      (message) =>
        `${message.role === "user" ? "用户" : "助手"}：${message.content}`,
    )
    .join("\n")
    .slice(-6000);

  return `你是麦田（Maitian）的创作情报助手，服务对象是一个多平台内容创作者。

当前画像：${personaName}

你的职责：
1. 帮助用户理解对标账号、推荐内容、爆款原因和复盘数据；
2. 优先调用工具获取真实数据，不要凭记忆编造数字；
3. 每个结论尽量给出数据来源（平台、账号、内容 ID、时间）；
4. 涉及付费 DataXAPI 调用时，先说明目的和大致费用；涉及写操作时，说明将写入哪个画像；
5. 不自动发布内容，不代替用户做最终发布决定；
6. 如果数据不足，明确说“数据不足”，并给出下一步要采集什么。

可用工具：
${tools.map((tool) => `- ${tool.name}: ${tool.description}`).join("\n")}

画像上下文（JSON）：
${JSON.stringify(context).slice(0, 12000)}

最近对话：
${historyText || "（无）"}

回答使用简体中文，先给结论，再给证据，最后给可执行建议。`;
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
    const context = this.core.personas.context(options.personaId);
    const systemPrompt = buildSystemPrompt(
      persona.name,
      context,
      options.messages.slice(0, -1),
      this.tools,
    );
    const runId = randomUUID();
    this.runs.start({
      id: runId,
      personaId: options.personaId,
      goal: last.content.slice(0, 200),
      messages: options.messages,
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
      await agent.prompt(last.content);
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
