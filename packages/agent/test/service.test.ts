import { beforeEach, expect, it, vi } from "vitest";
import type { CoreServices } from "@maitian/core";
import type { AgentRunRepository } from "@maitian/db";

const mock = vi.hoisted(() => ({
  abort: vi.fn(),
  prompt: vi.fn(),
  subscribe: vi.fn(),
  resolveModel: vi.fn(),
  lastSystemPrompt: "",
}));
vi.mock("@earendil-works/pi-agent-core", () => ({
  Agent: class {
    constructor(opts?: { initialState?: { systemPrompt?: string } }) {
      mock.lastSystemPrompt = opts?.initialState?.systemPrompt ?? "";
    }
    abort = mock.abort;
    prompt = mock.prompt;
    subscribe = mock.subscribe;
  },
}));
vi.mock("../src/tools.js", () => ({ createAgentTools: () => [] }));
vi.mock("../src/model.js", () => ({
  AgentNotConfiguredError: class extends Error {},
  resolveAgentModel: mock.resolveModel,
}));
import { AgentService, type AgentStreamEvent } from "../src/service.js";

let finish: ReturnType<typeof vi.fn>;
let start: ReturnType<typeof vi.fn>;
let service: AgentService;
beforeEach(() => {
  vi.resetAllMocks();
  mock.resolveModel.mockReturnValue({
    models: { streamSimple: vi.fn() },
    model: {},
  });
  finish = vi.fn();
  start = vi.fn();
  service = new AgentService(
    { provider: "test", model: "test", apiKey: "", baseUrl: "" },
    {
      personas: { get: () => ({ name: "测试画像" }), context: () => ({}) },
    } as unknown as CoreServices,
    { start, finish } as unknown as AgentRunRepository,
  );
});
const messages = [{ role: "user" as const, content: "分析这条内容" }];

it("aborts the underlying model run and persists cancellation with partial text", async () => {
  const controller = new AbortController();
  const events: AgentStreamEvent[] = [];
  let complete!: () => void;
  mock.prompt.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  mock.abort.mockImplementation(() => complete());
  const run = service.run({
    personaId: "p1",
    messages,
    signal: controller.signal,
    onEvent: (event) => events.push(event),
  });
  await vi.waitFor(() => expect(mock.subscribe).toHaveBeenCalled());
  const notify = mock.subscribe.mock.calls[0]![0];
  notify({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta: "已有分析" },
  });
  controller.abort();
  await run;
  expect(mock.abort).toHaveBeenCalledOnce();
  expect(finish).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      result: "已有分析",
      toolCalls: [],
      status: "cancelled",
      model: "test/test",
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    }),
  );
  expect(events).toEqual([
    { type: "text", text: "已有分析", delta: "已有分析" },
  ]);
});

it("does not start a model or create a run for an already cancelled request", async () => {
  const controller = new AbortController();
  controller.abort();
  await service.run({
    personaId: "p1",
    messages,
    signal: controller.signal,
    onEvent: vi.fn(),
  });
  expect(mock.resolveModel).not.toHaveBeenCalled();
  expect(mock.prompt).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it("removes the abort listener after a completed run", async () => {
  const controller = new AbortController();
  const onEvent = vi.fn();
  mock.prompt.mockResolvedValue(undefined);
  await service.run({
    personaId: "p1",
    messages,
    signal: controller.signal,
    onEvent,
  });
  controller.abort();
  expect(mock.abort).not.toHaveBeenCalled();
  expect(finish).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      result: "",
      toolCalls: [],
      status: "done",
      model: "test/test",
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    }),
  );
  expect(onEvent).toHaveBeenCalledWith({ type: "done", text: "" });
});

it("records model failures instead of marking an incomplete response done", async () => {
  const onEvent = vi.fn();
  mock.prompt.mockRejectedValue(new Error("model unavailable"));
  await expect(
    service.run({ personaId: "p1", messages, onEvent }),
  ).rejects.toThrow("model unavailable");
  expect(finish).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ status: "failed" }),
  );
  expect(onEvent).toHaveBeenCalledWith({
    type: "error",
    message: "model unavailable",
  });
  expect(onEvent).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "done" }),
  );
});

it("tracks token usage, cost, and unique paired callIds for duplicate tool calls", async () => {
  const events: AgentStreamEvent[] = [];
  mock.prompt.mockImplementation(async () => {
    const notify = mock.subscribe.mock.calls[0]![0];
    notify({ type: "tool_execution_start", toolName: "library_get", args: { id: 1 } });
    notify({ type: "tool_execution_end", toolName: "library_get", isError: false });
    notify({ type: "tool_execution_start", toolName: "library_get", args: { id: 2 } });
    notify({ type: "tool_execution_end", toolName: "library_get", isError: false });
    notify({
      type: "message_end",
      message: {
        role: "assistant",
        usage: { input: 100, cacheRead: 20, output: 50, totalTokens: 170, cost: { total: 0.0042 } },
      },
    });
  });
  await service.run({
    personaId: "p1",
    messages,
    onEvent: (event) => events.push(event),
  });
  const toolEvents = events.filter((e) => e.type === "tool");
  expect(toolEvents).toHaveLength(4);
  expect(toolEvents[0]).toMatchObject({ phase: "start", callId: "library_get-1" });
  expect(toolEvents[1]).toMatchObject({ phase: "end", callId: "library_get-1" });
  expect(toolEvents[2]).toMatchObject({ phase: "start", callId: "library_get-2" });
  expect(toolEvents[3]).toMatchObject({ phase: "end", callId: "library_get-2" });
  expect(finish).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      status: "done",
      model: "test/test",
      promptTokens: 120,
      completionTokens: 50,
      totalTokens: 170,
      costUsd: 0.0042,
    }),
  );
});

it("hydrates account_work, episode, and insight references into the system prompt", async () => {
  mock.prompt.mockResolvedValue(undefined);
  const richService = new AgentService(
    { provider: "test", model: "test", apiKey: "", baseUrl: "" },
    {
      personas: { get: () => ({ name: "测试画像" }), context: () => ({}) },
      insights: {
        get: (id: number) =>
          id === 7
            ? {
                id: 7,
                personaId: "p1",
                kind: "rule",
                statement: "开头 3 秒直给结果",
                evidence: {},
                confidence: 0.9,
                source: "manual",
                createdAt: "2026-12-01T00:00:00Z",
              }
            : null,
      },
      publishRepo: {
        getEpisode: (id: string) =>
          id === "ep-9"
            ? {
                id: "ep-9",
                episode: 9,
                name: "第九期实战",
                schedule: "2026-12-05T18:00:00+08:00",
                libraryItemId: null,
              }
            : null,
        getTasks: () => [
          {
            platform: "bilibili",
            state: "published",
            url: "https://example.com/ep9",
            publishedAt: "2026-12-05T18:00:00+08:00",
            publishedTitle: "第九期实战",
          },
        ],
        metricsForEpisode: () => [
          {
            platform: "bilibili",
            day: "2026-12-06",
            views: 15000,
            likes: 600,
            comments: 40,
            favorites: 220,
            shares: 15,
          },
        ],
        getSnapshot: () => ({
          episodeId: "ep-9",
          takenAt: "2026-12-05T10:00:00Z",
          project: { platforms: { bilibili: { title: "B站标题快照" } } },
        }),
        accountVideos: () => [
          {
            platform: "bilibili",
            id: "BV1demo12345",
            title: "历史作品标题",
            url: "https://www.bilibili.com/video/BV1demo12345/",
            publishedAt: "2026-10-10T00:00:00Z",
            views: 99999,
            likes: 5000,
            comments: 200,
            favorites: 1200,
            shares: 88,
            collectedAt: "2026-12-06T00:00:00Z",
            active: true,
          },
        ],
      },
    } as unknown as CoreServices,
    { start, finish } as unknown as AgentRunRepository,
  );
  await richService.run({
    personaId: "p1",
    messages: [
      {
        role: "user",
        content: "对比分析这三项",
        references: [
          { type: "insight", id: "7", label: "开头 3 秒直给结果" },
          { type: "episode", id: "ep-9", label: "第九期实战" },
          { type: "account_work", id: "bilibili:BV1demo12345", label: "历史作品标题" },
        ],
      },
    ],
    onEvent: () => {},
  });
  expect(mock.lastSystemPrompt).toContain("开头 3 秒直给结果");
  expect(mock.lastSystemPrompt).toContain("B站标题快照");
  expect(mock.lastSystemPrompt).toContain("BV1demo12345");
  expect(mock.lastSystemPrompt).toContain("99999");
});

it("forwards thinking start/delta/end events in chronological order", async () => {
  const events: unknown[] = [];
  mock.prompt.mockImplementation(async () => {
    const notify = mock.subscribe.mock.calls.at(-1)![0];
    notify({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_start" },
    });
    notify({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_delta", delta: "先看基线，" },
    });
    notify({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_delta", delta: "再给建议。" },
    });
    notify({
      type: "message_update",
      assistantMessageEvent: {
        type: "thinking_end",
        content: "先看基线，再给建议。",
      },
    });
    notify({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: "最终结论" },
    });
  });

  await service.run({
    personaId: "p1",
    messages,
    onEvent: (event) => events.push(event),
  });

  expect(events).toEqual([
    { type: "thinking", phase: "start" },
    { type: "thinking", phase: "delta", delta: "先看基线，", text: "先看基线，" },
    {
      type: "thinking",
      phase: "delta",
      delta: "再给建议。",
      text: "先看基线，再给建议。",
    },
    { type: "thinking", phase: "end", text: "先看基线，再给建议。" },
    { type: "text", text: "最终结论", delta: "最终结论" },
    { type: "done", text: "最终结论" },
  ]);
});
