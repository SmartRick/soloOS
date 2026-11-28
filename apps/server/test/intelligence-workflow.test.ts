import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { median, engagementOf, type LibraryItem } from "@maitian/shared";
import { createContext, type AppContext } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import { HttpError } from "../src/http.js";
import { registerContentRoutes } from "../src/routes/content.js";
import { registerLibraryRoutes } from "../src/routes/library.js";
import { registerBenchmarkRoutes } from "../src/routes/benchmarks.js";
import { registerIntelRoutes } from "../src/routes/intel.js";
import { registerPersonaRoutes } from "../src/routes/personas.js";

let app: FastifyInstance;
let ctx: AppContext;
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-intelligence-"));
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo: true,
    dataDir: dir,
    dbPath: path.join(dir, "demo.db"),
    datax: { ...base.datax, apiKey: "" },
    agent: { ...base.agent, apiKey: "" },
  });
  app = Fastify({ logger: false });
  app.setErrorHandler((error, _request, reply) =>
    reply
      .code(error instanceof HttpError ? error.statusCode : 400)
      .send({ message: (error as Error).message }),
  );
  registerContentRoutes(app, ctx);
  registerLibraryRoutes(app, ctx);
  registerBenchmarkRoutes(app, ctx);
  registerIntelRoutes(app, ctx);
  registerPersonaRoutes(app, ctx);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("External calls are disabled");
    }),
  );
});

afterEach(async () => {
  await app.close();
  ctx.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

it("opens collected works and full content details only within their persona", async () => {
  const id = "demo-creator";
  const benchmark = ctx.core.benchmarks.list(id)[0]!;
  const url = "/api/personas/" + id + "/benchmarks/" + benchmark.id;
  const response = await app.inject(url);
  expect(response.statusCode).toBe(200);
  const detail = response.json();
  expect(detail.posts).toHaveLength(3);
  expect(detail.stats.baseline).toBe(
    median(
      detail.posts.map(
        (post: { metrics: Parameters<typeof engagementOf>[0] }) =>
          engagementOf(post.metrics),
      ),
    ),
  );
  expect(
    (await app.inject("/api/personas/demo-novel/benchmarks/" + benchmark.id))
      .statusCode,
  ).toBe(404);
  const post = detail.posts[0];
  const contentUrl =
    "/api/personas/" + id + "/content/" + post.platform + "/" + post.postId;
  ctx.core.posts.addMetrics(
    post.platform,
    post.postId,
    { likes: 77, views: 200, favorites: 13, comments: 7, shares: 3 },
    "2026-11-01T00:00:00Z",
  );
  const content = (await app.inject(contentUrl)).json();
  expect(content.post.postId).toBe(post.postId);
  expect(content.author.authorId).toBe(post.authorId);
  expect(content.media.length).toBeGreaterThan(0);
  expect(content.history[0].likes).toBe(77);
  expect(
    content.history.map((row: { collectedAt: string }) => row.collectedAt),
  ).toEqual(
    content.history
      .map((row: { collectedAt: string }) => row.collectedAt)
      .sort(),
  );
  expect(
    (await app.inject(contentUrl.replace(id, "demo-novel"))).statusCode,
  ).toBe(404);
});

it("edits account metadata and excludes paused accounts from refresh", async () => {
  const benchmark = ctx.core.benchmarks.list("demo-creator")[0]!;
  const url = "/api/personas/demo-creator/benchmarks/" + benchmark.id;
  expect(
    (
      await app.inject({
        method: "PATCH",
        url: url.replace("demo-creator", "demo-novel"),
        payload: { active: false },
      })
    ).statusCode,
  ).toBe(404);
  const response = await app.inject({
    method: "PATCH",
    url,
    payload: {
      name: "重点观察账号",
      note: "每周复盘",
      tags: ["口播"],
      active: false,
    },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    name: "重点观察账号",
    tags: ["口播"],
    active: false,
  });
  const refreshed = (
    await app.inject({
      method: "POST",
      url: "/api/personas/demo-creator/benchmarks/refresh",
    })
  ).json();
  expect(refreshed.results).toHaveLength(3);
  expect(
    refreshed.results.every(
      (item: { id: number; ok: boolean }) =>
        item.ok && item.id !== benchmark.id,
    ),
  ).toBe(true);
});

it("keeps one saved source, preserves drafts on repeated bookmarks and supports stage/archive recovery", async () => {
  const post = ctx.core.recommendations.list("demo-creator").at(-1)!.post!;
  const input = {
    personaId: "demo-creator",
    title: post.title,
    platform: post.platform,
    postId: post.postId,
  };
  const saved = (
    await app.inject({ method: "POST", url: "/api/library", payload: input })
  ).json<LibraryItem>();
  const url = "/api/personas/demo-creator/library/" + saved.id;
  const notes = "长草稿".repeat(1000);
  const updated = await app.inject({
    method: "PATCH",
    url,
    payload: {
      status: "scripting",
      angle: "自己的实践角度",
      notes,
      tags: ["原创"],
    },
  });
  expect(updated.statusCode).toBe(200);
  expect(updated.json()).toMatchObject({
    kind: "topic",
    status: "scripting",
    notes,
  });
  const duplicate = (
    await app.inject({
      method: "POST",
      url: "/api/library",
      payload: { ...input, notes: "新的推荐理由" },
    })
  ).json();
  expect(duplicate).toMatchObject({
    id: saved.id,
    status: "scripting",
    notes,
    angle: "自己的实践角度",
    tags: ["原创"],
  });
  expect(
    ctx.core.library
      .list("demo-creator")
      .filter(
        (item) =>
          item.platform === post.platform && item.postId === post.postId,
      ),
  ).toHaveLength(1);
  expect(
    (
      await app.inject({
        method: "PATCH",
        url: url.replace("demo-creator", "demo-novel"),
        payload: { notes: "错误画像" },
      })
    ).statusCode,
  ).toBe(404);
  expect(
    (await app.inject(url.replace("demo-creator", "demo-novel"))).statusCode,
  ).toBe(404);
  expect(
    (
      await app.inject({
        method: "PATCH",
        url,
        payload: {
          platform: post.platform === "douyin" ? "xiaohongshu" : "douyin",
        },
      })
    ).statusCode,
  ).toBe(400);
  await app.inject({ method: "PATCH", url, payload: { status: "archived" } });
  const archivedDuplicate = (
    await app.inject({ method: "POST", url: "/api/library", payload: input })
  ).json();
  expect(archivedDuplicate.status).toBe("archived");
  await app.inject({ method: "PATCH", url, payload: { status: "saved" } });
  expect((await app.inject(url)).json()).toMatchObject({
    notes,
    status: "saved",
  });
});

it("persists and clears the target platform for manually created drafts", async () => {
  const created = (
    await app.inject({
      method: "POST",
      url: "/api/library",
      payload: {
        personaId: "demo-creator",
        title: "手动草稿",
        platform: "douyin",
      },
    })
  ).json();
  const url = "/api/personas/demo-creator/library/" + created.id;
  const changed = await app.inject({
    method: "PATCH",
    url,
    payload: { platform: "bilibili", status: "scripting" },
  });
  expect(changed.statusCode).toBe(200);
  expect(changed.json()).toMatchObject({
    platform: "bilibili",
    status: "scripting",
    kind: "topic",
  });
  await app.inject({ method: "PATCH", url, payload: { platform: null } });
  expect((await app.inject(url)).json().platform).toBeNull();
});

it("keeps recommendation feedback and stable IDs across regeneration and dates", async () => {
  const repo = ctx.core.recommendations;
  const original = repo.list("demo-creator")[0]!;
  const candidate = {
    platform: original.platform,
    postId: original.postId,
    score: 83,
    reasons: original.reasons,
  };
  repo.setStatus(original.id, "ignored");
  repo.replaceForDay("demo-creator", original.day, [candidate]);
  expect(repo.list("demo-creator", original.day)).toHaveLength(1);
  expect(repo.get(original.id)).toMatchObject({ status: "ignored", score: 83 });
  repo.replaceForDay("demo-creator", "2027-01-02", [candidate]);
  const next = repo.list("demo-creator", "2027-01-02")[0]!;
  expect(next.status).toBe("ignored");
  await app.inject({
    method: "PATCH",
    url: "/api/recommendations/" + next.id,
    payload: { status: "saved" },
  });
  expect(repo.get(original.id)?.status).toBe("saved");
  const response = (
    await app.inject("/api/personas/demo-creator/recommendations")
  ).json();
  expect(response.day).toBe("2027-01-02");
  expect(response.days).toContain(original.day);
  expect(response.items[0].status).toBe("saved");
  expect(
    (
      await app.inject({
        method: "PATCH",
        url: "/api/recommendations/999999",
        payload: { status: "ignored" },
      })
    ).statusCode,
  ).toBe(404);
});

it("applies persona exclusion keywords when refreshing local recommendation candidates", async () => {
  const persona = ctx.core.personas.get("demo-creator")!;
  const recommendation = ctx.core.recommendations.list(persona.id).at(-1)!;
  const title = recommendation.post!.title;
  ctx.core.personas.update(persona.id, {
    keywords: [
      ...persona.keywords,
      { keyword: title, kind: "exclude", weight: 2 },
    ],
  });
  const result = await ctx.core.discovery.recommend(persona.id);
  expect(result.some((item) => item.postId === recommendation.postId)).toBe(
    false,
  );
  expect(
    ctx.core.recommendations
      .list(persona.id)
      .some((item) => item.postId === recommendation.postId),
  ).toBe(false);
  expect(ctx.core.library.list(persona.id)).toHaveLength(6);
});

it("updates own account settings with ownership checks and clears optional browser fields", async () => {
  const account = ctx.core.accounts.list("demo-creator")[0]!;
  const url = "/api/accounts/" + encodeURIComponent(account.id);
  expect(
    (
      await app.inject({
        method: "PATCH",
        url,
        payload: { personaId: "demo-novel", enabled: false },
      })
    ).statusCode,
  ).toBe(404);
  const set = await app.inject({
    method: "PATCH",
    url,
    payload: {
      personaId: "demo-creator",
      displayName: "剪辑主账号",
      chromePort: 9555,
      chromeProfile: "profiles/creator",
      enabled: false,
    },
  });
  expect(set.json()).toMatchObject({
    displayName: "剪辑主账号",
    chromePort: 9555,
    enabled: false,
  });
  const clear = await app.inject({
    method: "PATCH",
    url,
    payload: {
      personaId: "demo-creator",
      chromePort: null,
      chromeProfile: null,
      enabled: true,
    },
  });
  expect(clear.json()).toMatchObject({
    chromePort: null,
    chromeProfile: null,
    enabled: true,
  });
});


it("versions drafts, rejects stale writes, and keeps folders scoped to the persona", async () => {
  const personaId = "demo-creator";
  const created = (
    await app.inject({
      method: "POST",
      url: "/api/library",
      payload: { personaId, title: "Versioned draft" },
    })
  ).json<LibraryItem>();
  const url = "/api/personas/" + personaId + "/library/" + created.id;
  expect(created.revision).toBe(0);
  expect(created.body).toBe("");

  const first = await app.inject({
    method: "PATCH",
    url,
    payload: {
      body: "First draft body",
      status: "scripting",
      expectedRevision: 0,
    },
  });
  expect(first.statusCode).toBe(200);
  expect(first.json()).toMatchObject({
    body: "First draft body",
    status: "scripting",
    revision: 1,
  });

  const stale = await app.inject({
    method: "PATCH",
    url,
    payload: { body: "Stale overwrite", expectedRevision: 0 },
  });
  expect(stale.statusCode).toBe(409);
  expect((await app.inject(url)).json().body).toBe("First draft body");

  const versions = (
    await app.inject({ url: url + "/versions" })
  ).json<{ items: Array<{ id: number; revision: number; body: string }> }>();
  expect(versions.items.map((item) => item.revision)).toEqual([1, 0]);
  const restored = await app.inject({
    method: "POST",
    url: url + "/versions/" + versions.items[1]!.id + "/restore",
  });
  expect(restored.statusCode).toBe(200);
  expect(restored.json()).toMatchObject({
    body: "",
    revision: 2,
    status: "saved",
  });

  const folder = (
    await app.inject({
      method: "POST",
      url: "/api/personas/" + personaId + "/library-folders",
      payload: { name: "Folder A" },
    })
  ).json<{ id: number; itemCount: number }>();
  const moved = await app.inject({
    method: "PATCH",
    url,
    payload: { folderId: folder.id, expectedRevision: 2 },
  });
  expect(moved.json()).toMatchObject({ folderId: folder.id, revision: 3 });
  const folders = (
    await app.inject({ url: "/api/personas/" + personaId + "/library-folders" })
  ).json<{ items: Array<{ id: number; name: string; itemCount: number }> }>();
  expect(folders.items.find((item) => item.id === folder.id)?.itemCount).toBe(1);

  expect(
    (
      await app.inject({
        method: "PATCH",
        url,
        payload: { status: "selected" },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await app.inject({
        url:
          "/api/personas/demo-novel/library/" + created.id + "/versions",
      })
    ).statusCode,
  ).toBe(404);

  await app.inject({
    method: "DELETE",
    url:
      "/api/personas/" + personaId + "/library-folders/" + folder.id,
  });
  expect((await app.inject(url)).json().folderId).toBeNull();
});

it("stores Agent edits as proposals and applies them with revision guards", async () => {
  const personaId = "demo-creator";
  const created = (
    await app.inject({
      method: "POST",
      url: "/api/library",
      payload: {
        personaId,
        title: "Agent proposal draft",
        body: "第一行\n第二行\n第三行",
        notes: "原始素材",
      },
    })
  ).json<LibraryItem>();
  const itemUrl = "/api/personas/" + personaId + "/library/" + created.id;
  const propose = (payload: Record<string, unknown>) =>
    app.inject({
      method: "POST",
      url: itemUrl + "/proposals",
      payload,
    });

  const proposed = await propose({
    baseRevision: created.revision,
    summary: "改写第二行并进入创作中",
    patch: {
      body: "第一行\n第二行（改写）\n第三行",
      status: "scripting",
    },
  });
  expect(proposed.statusCode).toBe(201);
  const proposal = proposed.json<{
    id: number;
    itemId: number;
    baseRevision: number;
    status: string;
  }>();
  expect(proposal).toMatchObject({
    itemId: created.id,
    baseRevision: 0,
    status: "pending",
  });

  const duplicate = (
    await propose({
      baseRevision: 0,
      patch: {
        body: "第一行\n第二行（改写）\n第三行",
        status: "scripting",
      },
    })
  ).json<{ id: number }>();
  expect(duplicate.id).toBe(proposal.id);

  expect(
    (
      await app.inject({
        url: "/api/personas/demo-novel/library/" + created.id + "/proposals",
      })
    ).statusCode,
  ).toBe(404);
  expect(
    (
      await propose({
        baseRevision: 0,
        patch: { platform: "douyin" },
      })
    ).statusCode,
  ).toBe(400);

  const userEdit = await app.inject({
    method: "PATCH",
    url: itemUrl,
    payload: { notes: "用户补充", expectedRevision: 0 },
  });
  expect(userEdit.statusCode).toBe(200);
  expect(
    (
      await app.inject({
        method: "POST",
        url:
          "/api/personas/" +
          personaId +
          "/library-proposals/" +
          proposal.id +
          "/apply",
        payload: {},
      })
    ).statusCode,
  ).toBe(409);

  const applied = await app.inject({
    method: "POST",
    url:
      "/api/personas/" +
      personaId +
      "/library-proposals/" +
      proposal.id +
      "/apply",
    payload: { force: true },
  });
  expect(applied.statusCode).toBe(200);
  const result = applied.json<{
    item: LibraryItem;
    proposal: { status: string };
    discardedOthers: number;
  }>();
  expect(result.item).toMatchObject({
    body: "第一行\n第二行（改写）\n第三行",
    notes: "用户补充",
    status: "scripting",
    revision: 2,
  });
  expect(result.proposal.status).toBe("applied");
  expect(result.discardedOthers).toBe(0);

  expect(
    (
      await app.inject({
        method: "POST",
        url:
          "/api/personas/" +
          personaId +
          "/library-proposals/" +
          proposal.id +
          "/apply",
        payload: {},
      })
    ).statusCode,
  ).toBe(409);

  const firstOfTwo = (
    await propose({
      baseRevision: 2,
      summary: "换标题",
      patch: { title: "新标题" },
    })
  ).json<{ id: number }>();
  const secondOfTwo = (
    await propose({
      baseRevision: 2,
      summary: "补备注",
      patch: { notes: "另一个建议" },
    })
  ).json<{ id: number }>();
  const firstApply = await app.inject({
    method: "POST",
    url:
      "/api/personas/" +
      personaId +
      "/library-proposals/" +
      firstOfTwo.id +
      "/apply",
    payload: {},
  });
  expect(firstApply.statusCode).toBe(200);
  const firstResult = firstApply.json<{
    item: LibraryItem;
    discardedOthers: number;
  }>();
  expect(firstResult.item).toMatchObject({ title: "新标题", revision: 3 });
  expect(firstResult.discardedOthers).toBe(1);
  expect(
    (
      await app.inject({
        method: "POST",
        url:
          "/api/personas/" +
          personaId +
          "/library-proposals/" +
          secondOfTwo.id +
          "/apply",
        payload: {},
      })
    ).statusCode,
  ).toBe(409);
  const discardedList = (
    await app.inject({ url: itemUrl + "/proposals?status=discarded" })
  ).json<{ items: Array<{ id: number }> }>();
  expect(discardedList.items.some((row) => row.id === secondOfTwo.id)).toBe(
    true,
  );

  const third = (
    await propose({
      baseRevision: 3,
      summary: "换标签",
      patch: { tags: ["验证"] },
    })
  ).json<{ id: number }>();
  const discarded = await app.inject({
    method: "POST",
    url:
      "/api/personas/" +
      personaId +
      "/library-proposals/" +
      third.id +
      "/discard",
  });
  expect(discarded.statusCode).toBe(200);
  expect(discarded.json().proposal.status).toBe("discarded");
  expect((await app.inject(itemUrl)).json()).toMatchObject({
    title: "新标题",
    notes: "用户补充",
  });
});
