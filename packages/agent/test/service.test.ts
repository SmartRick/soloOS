import { beforeEach, expect, it, vi } from "vitest";
import type { CoreServices } from "@maitian/core";
import type { AgentRunRepository } from "@maitian/db";

const mock = vi.hoisted(() => ({
  abort: vi.fn(),
  prompt: vi.fn(),
  subscribe: vi.fn(),
  resolveModel: vi.fn(),
}));
vi.mock("@earendil-works/pi-agent-core", () => ({
  Agent: class {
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
  expect(finish).toHaveBeenCalledWith(expect.any(String), {
    result: "已有分析",
    toolCalls: [],
    status: "cancelled",
  });
  expect(events).toEqual([{ type: "text", text: "已有分析" }]);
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
  expect(finish).toHaveBeenCalledWith(expect.any(String), {
    result: "",
    toolCalls: [],
    status: "done",
  });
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
