import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { testFeishu } from "@maitian/publish";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createContext, type AppContext } from "../src/context.js";

const tempDirs: string[] = [];
let app: FastifyInstance | undefined;
let ctx: AppContext | undefined;

async function boot(demo = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-closure-"));
  tempDirs.push(dir);
  const rootPath = path.join(dir, "videos");
  fs.mkdirSync(rootPath, { recursive: true });
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo,
    dataDir: dir,
    dbPath: path.join(dir, "maitian.db"),
    datax: { ...base.datax, apiKey: "" },
    agent: { ...base.agent, apiKey: "" },
    mcp: { token: "" },
  });
  app = await createApp(ctx);
  return { app, ctx, dir, rootPath };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await app?.close();
  ctx?.db.close();
  app = undefined;
  ctx = undefined;
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 });
    }
  }
});

describe("platform bug fixes and productized closures", () => {
  it("fails testFeishu and notify-test on non-OK HTTP or non-JSON responses instead of false positives", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>404 Not Found</html>", { status: 404 })),
    );
    const bad = await testFeishu("https://open.feishu.cn/open-apis/bot/v2/hook/bad");
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("HTTP 404");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ code: 0, msg: "success" }), { status: 200 })),
    );
    const good = await testFeishu("https://open.feishu.cn/open-apis/bot/v2/hook/ok");
    expect(good.ok).toBe(true);

    const env = await boot(false);
    const unconfigured = await env.app.inject({
      method: "POST",
      url: "/api/publish/notify-test",
      payload: { message: "hello" },
    });
    expect(unconfigured.statusCode).toBe(400);
    expect(unconfigured.json().ok).toBe(false);

    env.ctx.publishConfig.update({
      feishuWebhook: "https://open.feishu.cn/open-apis/bot/v2/hook/test",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>502 Bad Gateway</html>", { status: 502 })),
    );
    const failed = await env.app.inject({
      method: "POST",
      url: "/api/publish/notify-test",
      payload: { message: "hello" },
    });
    expect(failed.statusCode).toBe(502);
    expect(failed.json().ok).toBe(false);
  });

  it("allows clearing pluginDir, secrets, and persona follower bounds, plus persona restore", async () => {
    const env = await boot(false);
    env.ctx.publishConfig.update({
      pluginDir: "/tmp/local-plugin",
      feishuWebhook: "https://open.feishu.cn/hook/abc",
      web: { key: "secret-key", widgetToken: "wt-123" },
    });
    const cleared = env.ctx.publishConfig.update({
      pluginDir: "",
      feishuWebhook: "",
      web: { key: "", widgetToken: "" },
    });
    expect(cleared.pluginDir).toBeUndefined();
    expect(cleared.feishuWebhook).toBe("");
    expect(cleared.web.key).toBe("");
    expect(cleared.web.widgetToken).toBe("");

    const created = await env.app.inject({
      method: "POST",
      url: "/api/personas",
      payload: {
        name: "可清空测试",
        targetFollowersMin: 1000,
        targetFollowersMax: 50000,
      },
    });
    expect(created.statusCode).toBe(201);
    const persona = created.json();
    expect(persona.targetFollowersMin).toBe(1000);

    const patched = await env.app.inject({
      method: "PATCH",
      url: `/api/personas/${encodeURIComponent(persona.id)}`,
      payload: { targetFollowersMin: null, targetFollowersMax: null },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().targetFollowersMin ?? null).toBeNull();
    expect(patched.json().targetFollowersMax ?? null).toBeNull();

    const archived = await env.app.inject({
      method: "DELETE",
      url: `/api/personas/${encodeURIComponent(persona.id)}`,
    });
    expect(archived.statusCode).toBe(204);

    const restored = await env.app.inject({
      method: "POST",
      url: `/api/personas/${encodeURIComponent(persona.id)}/restore`,
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json().status).toBe("active");
  });

  it("supports episode PATCH, multipart media upload/delete, forceUpdate package sync, and instagram validation", async () => {
    const env = await boot(false);
    env.ctx.publishConfig.update({ rootPath: env.rootPath });
    const persona = env.ctx.core.personas.list()[0]!;

    const libRes = await env.app.inject({
      method: "POST",
      url: "/api/library",
      payload: {
        personaId: persona.id,
        title: "初版标题",
        body: "初版正文内容",
        targetPlatforms: ["xhs", "instagram"],
      },
    });
    expect(libRes.statusCode).toBe(201);
    const item = libRes.json();

    const pkgRes = await env.app.inject({
      method: "POST",
      url: `/api/personas/${encodeURIComponent(persona.id)}/library/${item.id}/publish-package`,
      payload: { mode: "create", episode: 5 },
    });
    expect(pkgRes.statusCode).toBe(201);
    const epId = pkgRes.json().episode.id as string;
    const epDir = pkgRes.json().dir as string;
    expect(fs.existsSync(path.join(epDir, "publish.json"))).toBe(true);

    // Edit metadata via PATCH
    const patchRes = await env.app.inject({
      method: "PATCH",
      url: `/api/publish/episodes/${encodeURIComponent(epId)}`,
      payload: { name: "修订后标题", episode: 6, schedule: "2026-12-20 19:00" },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().name).toBe("修订后标题");
    expect(patchRes.json().episode).toBe(6);

    // Upload cover via multipart
    const boundary = "----maitianTestBoundary";
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zb9sAAAAASUVORK5CYII=",
      "base64",
    );
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      pngBytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const uploadRes = await env.app.inject({
      method: "POST",
      url: `/api/publish/episodes/${encodeURIComponent(epId)}/media?kind=cover&slot=3x4`,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.json().uploaded).toBe("封面/cover-3x4.png");
    expect(fs.existsSync(path.join(epDir, "封面", "cover-3x4.png"))).toBe(true);

    // Force-sync updated draft back while preserving uploaded cover
    await env.app.inject({
      method: "PATCH",
      url: `/api/personas/${encodeURIComponent(persona.id)}/library/${item.id}`,
      payload: { title: "同步新版标题", body: "a".repeat(2300) },
    });
    const syncRes = await env.app.inject({
      method: "POST",
      url: `/api/personas/${encodeURIComponent(persona.id)}/library/${item.id}/publish-package`,
      payload: { mode: "create", forceUpdate: true, platforms: ["xhs", "instagram"] },
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().updated).toBe(true);
    const diskJson = JSON.parse(
      fs.readFileSync(path.join(epDir, "publish.json"), "utf8"),
    ) as { covers?: Record<string, string>; platforms?: Record<string, Record<string, unknown>> };
    expect(diskJson.covers?.["3x4"]).toBe("封面/cover-3x4.png");

    // Offline validate checks instagram caption length > 2200
    diskJson.platforms!.instagram!.caption = "x".repeat(2250);
    fs.writeFileSync(path.join(epDir, "publish.json"), JSON.stringify(diskJson), "utf8");
    const valRes = await env.app.inject({
      method: "POST",
      url: `/api/publish/episodes/${encodeURIComponent(epId)}/validate`,
    });
    expect(valRes.statusCode).toBe(200);
    expect(valRes.json().ok).toBe(false);
    expect(
      (valRes.json().errors as string[]).some((e) => e.includes("Instagram")),
    ).toBe(true);

    // Delete uploaded media
    const delMedia = await env.app.inject({
      method: "DELETE",
      url: `/api/publish/episodes/${encodeURIComponent(epId)}/media?rel=${encodeURIComponent("封面/cover-3x4.png")}`,
    });
    expect(delMedia.statusCode).toBe(200);
    expect(delMedia.json().items).toHaveLength(0);
  });

  it("supports runtime config hot-update with masked secrets, insights CRUD, conversation rename lock, and archive status/delete", async () => {
    const env = await boot(false);
    const persona = env.ctx.core.personas.list()[0]!;

    // Runtime config
    const rtPatch = await env.app.inject({
      method: "PATCH",
      url: "/api/system/runtime-config",
      headers: { origin: "http://127.0.0.1:8790", host: "127.0.0.1:8790" },
      payload: {
        datax: { apiKey: "dx_test_secret_9876", dailyBudgetUsd: 5.5 },
        agent: { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-proj-1234567890" },
        mcp: { token: "mcp-tok-abcdef" },
      },
    });
    expect(rtPatch.statusCode).toBe(200);
    const rtBody = rtPatch.json();
    expect(rtBody.datax.apiKeyConfigured).toBe(true);
    expect(rtBody.datax.apiKeyMasked).toContain("••••");
    expect(JSON.stringify(rtBody)).not.toContain("dx_test_secret_9876");
    expect(JSON.stringify(rtBody)).not.toContain("sk-proj-1234567890");
    expect(env.ctx.datax.configured).toBe(true);

    const rtClear = await env.app.inject({
      method: "PATCH",
      url: "/api/system/runtime-config",
      headers: { origin: "http://127.0.0.1:8790", host: "127.0.0.1:8790" },
      payload: { datax: { apiKey: null }, mcp: { token: null } },
    });
    expect(rtClear.statusCode).toBe(200);
    expect(rtClear.json().datax.apiKeyConfigured).toBe(false);
    expect(rtClear.json().mcp.tokenRequired).toBe(false);

    // Insights CRUD
    const insCreate = await env.app.inject({
      method: "POST",
      url: "/api/insights",
      payload: { personaId: persona.id, kind: "hook", statement: "前3秒抛结论" },
    });
    expect(insCreate.statusCode).toBe(201);
    const insId = insCreate.json().id as number;
    const insPatch = await env.app.inject({
      method: "PATCH",
      url: `/api/personas/${encodeURIComponent(persona.id)}/insights/${insId}`,
      payload: { statement: "前3秒先给对比结果", confidence: 0.9 },
    });
    expect(insPatch.statusCode).toBe(200);
    expect(insPatch.json().statement).toBe("前3秒先给对比结果");
    const insDel = await env.app.inject({
      method: "DELETE",
      url: `/api/personas/${encodeURIComponent(persona.id)}/insights/${insId}`,
    });
    expect(insDel.statusCode).toBe(204);

    // Conversation manual rename lock survives subsequent message save
    const convCreate = await env.app.inject({
      method: "POST",
      url: `/api/personas/${encodeURIComponent(persona.id)}/conversations`,
    });
    const convId = convCreate.json().id as string;
    const renamed = await env.app.inject({
      method: "PATCH",
      url: `/api/personas/${encodeURIComponent(persona.id)}/conversations/${convId}`,
      payload: { title: "选题周会专用" },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().title).toBe("选题周会专用");
    const afterMsg = await env.app.inject({
      method: "PATCH",
      url: `/api/personas/${encodeURIComponent(persona.id)}/conversations/${convId}`,
      payload: {
        revision: renamed.json().revision,
        messages: [
          {
            id: "m1",
            role: "user",
            content: "这段很长的首条提问不应该覆盖手动标题",
            createdAt: new Date().toISOString(),
          },
        ],
      },
    });
    expect(afterMsg.statusCode).toBe(200);
    expect(afterMsg.json().title).toBe("选题周会专用");

    // Archive server-side status filter & delete
    const callOk = env.ctx.core.repositories.archive.startCall({
      capability: "douyin.search",
      method: "GET",
      path: "/x",
      params: {},
    });
    env.ctx.core.repositories.archive.finishCall(callOk, { status: "ok" });
    const callErr = env.ctx.core.repositories.archive.startCall({
      capability: "xhs.search",
      method: "GET",
      path: "/y",
      params: {},
    });
    env.ctx.core.repositories.archive.finishCall(callErr, { status: "error" });
    const errOnly = await env.app.inject({
      url: "/api/archive/calls?status=error",
    });
    expect(errOnly.statusCode).toBe(200);
    expect(errOnly.json().items).toHaveLength(1);
    expect(errOnly.json().items[0].id).toBe(callErr);
    const delCall = await env.app.inject({
      method: "DELETE",
      url: `/api/archive/calls/${callErr}`,
    });
    expect(delCall.statusCode).toBe(200);
  });
});
