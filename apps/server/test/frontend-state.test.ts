import { afterEach, expect, it, vi } from "vitest";
import type { ConversationSummary } from "@maitian/shared";
import { selectAvailablePersona } from "../../web/src/state/persona-selection.js";
import { groupConversations } from "../../web/src/conversations.js";
import { request, PERSONAS_INVALIDATED } from "../../web/src/api.js";

afterEach(() => vi.unstubAllGlobals());

it("validates stale stored persona IDs against the active database", () => {
  const items = [{ id: "demo-creator" }, { id: "demo-novel" }];
  expect(selectAvailablePersona(items, "小说写作技巧_sdlc", "deleted-id")?.id).toBe("demo-creator");
  expect(selectAvailablePersona(items, "deleted-id", "demo-novel")?.id).toBe("demo-novel");
  expect(selectAvailablePersona(items, "demo-novel", "demo-creator")?.id).toBe("demo-novel");
  expect(selectAvailablePersona([], "old", "old")).toBeNull();
});

it("refreshes a missing persona instead of displaying the raw server error", async () => {
  const events = new EventTarget();
  const invalidated = vi.fn(); events.addEventListener(PERSONAS_INVALIDATED, invalidated);
  vi.stubGlobal("window", events);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "persona not found: 小说写作技巧_sdlc" }), { status: 404 })));
  await expect(request("/api/personas/小说写作技巧_sdlc/recommendations")).rejects.toThrow("正在更新画像");
  expect(invalidated).toHaveBeenCalledOnce();
  expect(invalidated.mock.calls[0]![0].detail.personaId).toBe("小说写作技巧_sdlc");
});

it("groups conversation history by Beijing dates across midnight", () => {
  const summary = (id: string, updatedAt: string) => ({ id, updatedAt }) as ConversationSummary;
  const groups = groupConversations([
    summary("today", "2026-11-25T16:00:00Z"),
    summary("yesterday", "2026-11-25T15:59:59Z"),
    summary("week", "2026-11-22T00:00:00Z"),
    summary("earlier", "2026-11-01T00:00:00Z"),
  ], new Date("2026-11-25T17:00:00Z"));
  expect(groups.map((group) => [group.label, group.items[0]?.id])).toEqual([["今天", "today"], ["昨天", "yesterday"], ["近 7 天", "week"], ["更早", "earlier"]]);
});
