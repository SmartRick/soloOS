import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createAgentTools } from "@maitian/agent";
import { AGENT_REFERENCE_TYPES } from "@maitian/shared";
import type { AppContext as AgentContext } from "./context.js";

interface McpTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (
    id: string,
    params: any,
    signal?: AbortSignal,
  ) => Promise<{
    content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    isError?: boolean;
  }>;
}

const askSchema = {
  type: "object",
  properties: {
    personaId: { type: "string" },
    prompt: { type: "string" },
    contentId: { type: "number" },
    references: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: [...AGENT_REFERENCE_TYPES] },
          id: { type: "string" },
          label: { type: "string" },
          meta: { type: "string" },
        },
        required: ["type", "id"],
      },
    },
  },
  required: ["personaId", "prompt"],
  additionalProperties: false,
};

export function createMcpServer(ctx: AgentContext): Server {
  const server = new Server(
    { name: "maitian", version: "0.5.0" },
    {
      capabilities: { tools: {} },
      instructions:
        "麦田创作情报工作台。先调用 persona_list 选择画像，再读取画像上下文、对标、推荐和内容库。写操作会落到指定画像；content_import 和 discover_run 会产生 DataXAPI 费用。",
    },
  );

  const agentTools = createAgentTools(ctx.core) as unknown as McpTool[];
  const tools: McpTool[] = [
    ...agentTools,
    {
      name: "agent_ask",
      description:
        "把问题交给麦田的完整创作 Agent（会调用模型和工具，可能产生模型费用）。适合需要跨对标、推荐、内容库做判断和创作的请求。返回最终回答和工具调用摘要。",
      parameters: askSchema,
      execute: async (_id, params, signal) => {
        if (ctx.config.demo)
          throw new Error("演示模式不调用真实模型 API");
        if (!ctx.agent.configured)
          throw new Error("Agent 未配置：请设置 AGENT_PROVIDER / AGENT_MODEL / AGENT_API_KEY");
        let finalText = "";
        let runError: string | null = null;
        const toolsUsed: string[] = [];
        await ctx.agent.run({
          personaId: params.personaId,
          contentId: params.contentId,
          signal,
          messages: [
            {
              role: "user",
              content: String(params.prompt),
              references: params.references,
            },
          ],
          onEvent: (event) => {
            if (event.type === "text") finalText = event.text;
            if (event.type === "tool") toolsUsed.push(event.name);
            if (event.type === "done") finalText = event.text;
            if (event.type === "error") runError = event.message;
          },
        });
        if (runError) throw new Error(runError);
        return {
          content: [
            {
              type: "text",
              text:
                finalText +
                (toolsUsed.length
                  ? `\n\n---\n工具调用：${[...new Set(toolsUsed)].join("、")}`
                  : ""),
            },
          ],
        };
      },
    },
  ];

  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters as {
        type: "object";
        properties?: Record<string, unknown>;
        required?: string[];
      },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const tool = byName.get(request.params.name);
    if (!tool) {
      return {
        content: [
          { type: "text", text: `未知工具：${request.params.name}` },
        ],
        isError: true,
      };
    }
    try {
      const result = await tool.execute(
        randomUUID(),
        request.params.arguments ?? {},
        extra.signal,
      );
      return {
        content: result.content.map((part) =>
          part.type === "image" && part.data
            ? {
                type: "image" as const,
                data: part.data,
                mimeType: part.mimeType ?? "image/png",
              }
            : { type: "text" as const, text: part.text ?? "" },
        ),
        isError: result.isError,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: error instanceof Error ? error.message : String(error),
          },
        ],
        isError: true,
      };
    }
  });

  return server;
}
