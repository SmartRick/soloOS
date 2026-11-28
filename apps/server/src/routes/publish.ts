import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  migrateLegacyPublishData,
  testFeishu,
} from "@maitian/publish";
import { REPO_ROOT } from "../config.js";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const episodeParams = z.object({ id: z.string().min(1) });
const coverQuery = z.object({ k: z.string().max(40).default("") });
const shotQuery = z.object({ p: z.string().min(1).max(40) });
const widgetQuery = z.object({ t: z.string().max(200).optional() });
const syncBody = z.object({
  platforms: z.array(z.string().min(1).max(40)).max(20).optional(),
});
const followerBody = z.object({
  only: z.array(z.string().min(1).max(40)).max(20).optional(),
  skip: z.array(z.string().min(1).max(40)).max(20).optional(),
});
const platformBody = z.object({
  platforms: z.array(z.string().min(1).max(40)).max(20).optional(),
});
const feishuTestBody = z.object({
  webhook: z.string().max(2000).optional(),
});
const runBody = z.object({
  dir: z.string().min(1).max(4000),
  only: z.array(z.string().min(1).max(40)).max(20).nullable().optional(),
  force: z.boolean().optional(),
  now: z.boolean().optional(),
});
const widgetGuideQuery = z.object({
  base: z.string().url().max(2000).optional(),
});
const taskParams = z.object({
  id: z.string().min(1),
  platform: z.string().min(1),
});
const createBody = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  episode: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  dir: z.string().trim().max(4000).optional(),
  schedule: z.string().trim().max(80).nullable().optional(),
  libraryItemId: z.number().int().positive().nullable().optional(),
});
const taskBody = z.object({
  state: z.string().trim().min(1).max(40),
  detail: z.string().max(2000).optional(),
  url: z.string().trim().max(4000).nullable().optional(),
  tabId: z.number().int().nullable().optional(),
  publishedAt: z.string().trim().max(80).nullable().optional(),
  publishedTitle: z.string().trim().max(500).nullable().optional(),
});
const settingsBody = z.record(z.string(), z.unknown());
const migrateBody = z.object({ apply: z.boolean().optional() });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(400, "invalid request", result.error.issues);
  return result.data;
}

function widgetsEnabled(ctx: AppContext, provided: string | undefined) {
  const token = ctx.publishConfig.get().web?.widgetToken ?? "";
  if (!token || !provided) return false;
  const left = Buffer.from(token);
  const right = Buffer.from(provided);
  return (
    left.length === right.length && crypto.timingSafeEqual(left, right)
  );
}

function widgetScript(
  ctx: AppContext,
  file: string,
  base?: string,
) {
  const settings = ctx.publishConfig.get();
  const token = settings.web?.widgetToken ?? "";
  const origin =
    base ||
    (typeof settings.tunnel?.base === "string"
      ? settings.tunnel.base
      : "") ||
    `http://127.0.0.1:${settings.web?.port ?? 8787}`;
  return fs
    .readFileSync(
      path.join(REPO_ROOT, "scripts", "widget", file),
      "utf8",
    )
    .replace("__MAITIAN_URL__", origin)
    .replace("__WIDGET_TOKEN__", token)
    .replaceAll("/api/widget", "/api/publish/widget");
}

function widgetLoader(ctx: AppContext, base?: string) {
  return widgetScript(ctx, "maitian-loader.js", base);
}

export function registerPublishRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.get("/api/publish/status", async () => ctx.publish.status());

  app.get("/api/publish/widget", async (request, reply) => {
    const { t } = parse(widgetQuery, request.query);
    const header = request.headers["x-widget-token"];
    const provided =
      t ?? (typeof header === "string" ? header : undefined);
    if (!widgetsEnabled(ctx, provided))
      return reply.status(401).send({ error: "小组件口令不对" });
    return ctx.publishLegacy.widgetData();
  });

  app.get("/api/publish/widget/code", async (request, reply) => {
    const { t } = parse(widgetQuery, request.query);
    const header = request.headers["x-widget-token"];
    const provided =
      t ?? (typeof header === "string" ? header : undefined);
    if (!widgetsEnabled(ctx, provided))
      return reply.status(401).send();
    return reply
      .type("text/javascript; charset=utf-8")
      .send(widgetScript(ctx, "maitian-core.js"));
  });

  app.get("/api/publish/legacy/widget", async (request, reply) => {
    const { base } = parse(widgetGuideQuery, request.query);
    const token = ctx.publishConfig.get().web?.widgetToken ?? "";
    if (!token)
      return {
        enabled: false,
        code: "",
        html: '<meta charset="utf-8">没配 config.web.widgetToken',
      };
    return {
      enabled: true,
      code: widgetLoader(ctx, base),
      html: "",
    };
  });

  app.get("/api/publish/overview", async () => ctx.publish.overview());

  app.get("/api/publish/episodes", async () => ({
    items: ctx.publish.episodes(),
  }));

  app.get("/api/publish/traffic", async () => ctx.publish.traffic());

  app.get("/api/publish/calendar", async () => ctx.publish.calendar());

  app.get("/api/publish/sales", async () => ctx.publish.sales());

  app.get("/api/publish/episodes/:id/cover", async (request, reply) => {
    const { id } = parse(episodeParams, request.params);
    const { k } = parse(coverQuery, request.query);
    const cover = ctx.publishLegacy.cover(id, k);
    if (!cover) return reply.status(404).send();
    return reply.type(cover.mime).send(fs.readFileSync(cover.file));
  });

  app.get("/api/publish/episodes/:id/shot", async (request, reply) => {
    const { id } = parse(episodeParams, request.params);
    const { p } = parse(shotQuery, request.query);
    const shot = ctx.publishLegacy.shot(id, p);
    if (!shot) return reply.status(404).send();
    return reply.type(shot.mime).send(fs.readFileSync(shot.file));
  });

  app.get("/api/publish/legacy/overview", async () =>
    ctx.publishLegacy.overview(),
  );

  app.get("/api/publish/legacy/board", async () =>
    ctx.publishLegacy.board(),
  );

  app.get("/api/publish/legacy/traffic", async () =>
    ctx.publishLegacy.traffic(),
  );

  app.get("/api/publish/legacy/convert", async () =>
    ctx.publishLegacy.convert(),
  );

  app.get("/api/publish/legacy/system", async () =>
    ctx.publishLegacy.system(),
  );

  app.post("/api/publish/episodes/:id/sync", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const body = parse(syncBody, request.body ?? {});
    return ctx.publishActions.syncEpisode(id, body.platforms);
  });

  app.post("/api/publish/episodes/:id/metrics", async (request) => {
    const { id } = parse(episodeParams, request.params);
    return ctx.publishActions.collectMetrics(id);
  });

  app.post("/api/publish/metrics", async () =>
    ctx.publishActions.collectAllMetrics(),
  );

  app.post("/api/publish/plan", async (request) => {
    const body = parse(runBody.partial(), request.body ?? {});
    if (body.dir) {
      const name = ctx.publishActions.planDirectory(
        path.resolve(body.dir),
      );
      return { planned: name ? [name] : [], name };
    }
    return { planned: ctx.publishActions.scanPlans() };
  });

  app.post("/api/publish/adopt", async (request) => {
    const body = parse(runBody.pick({ dir: true }), request.body ?? {});
    return ctx.publishActions.adoptEpisode(
      path.resolve(body.dir),
    );
  });

  app.post("/api/publish/run", async (request) => {
    const body = parse(runBody, request.body ?? {});
    return ctx.publishActions.publishEpisode(body.dir, {
      only: body.only,
      force: body.force,
      now: body.now,
    });
  });

  app.post("/api/publish/submit", async (request) => {
    const body = parse(
      z.object({
        id: z.string().min(1).max(200),
        platform: z.string().min(1).max(40),
      }),
      request.body ?? {},
    );
    return ctx.publishActions.submitEpisode(
      body.id,
      body.platform,
    );
  });

  app.post("/api/publish/site/test", async (request) => {
    const body = parse(
      z.object({
        base: z.string().max(2000).optional(),
        adminPath: z.string().max(500).optional(),
        dashboardApi: z.string().max(500).optional(),
      }),
      request.body ?? {},
    );
    return ctx.publishActions.testSite(body);
  });

  app.post("/api/publish/sales/sync", async () => {
    return ctx.publishActions.syncSales();
  });

  app.post("/api/publish/site/sync", async () =>
    ctx.publishActions.syncSite(),
  );

  app.post("/api/publish/account-traffic", async (request) => {
    const body = parse(followerBody, request.body ?? {});
    return ctx.publishActions.collectAccountTraffic(body.skip);
  });

  app.post("/api/publish/followers", async (request) => {
    const body = parse(followerBody, request.body ?? {});
    return ctx.publishActions.collectFollowers(body.only, body.skip);
  });

  app.post("/api/publish/doctor", async (request) => {
    const body = parse(platformBody, request.body ?? {});
    return ctx.publishActions.checkPlatforms(body.platforms ?? []);
  });

  app.post("/api/publish/login", async (request) => {
    const body = parse(platformBody, request.body ?? {});
    await ctx.publishActions.openLogin(body.platforms ?? []);
    return { ok: true };
  });

  app.post("/api/publish/account-login", async (request) => {
    const body = parse(
      z.object({ id: z.string().min(1).max(80) }),
      request.body ?? {},
    );
    return ctx.publishActions.openAccountLogin(body.id);
  });

  app.post("/api/publish/integrations/feishu/test", async (request) => {
    const body = parse(feishuTestBody, request.body ?? {});
    const webhook =
      body.webhook?.trim() ||
      ctx.publishConfig.get().feishuWebhook ||
      "";
    const result = await testFeishu(webhook);
    ctx.publishRepo.setMeta(
      "integrations.feishu.lastTest",
      JSON.stringify({
        ...result,
        ts: new Date().toISOString(),
      }),
    );
    return result;
  });

  app.get("/api/publish/legacy/episodes/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const episode = ctx.publishLegacy.episode(id);
    if (!episode) notFound(`publish episode not found: ${id}`);
    return episode;
  });

  app.get("/api/publish/episodes/:id", async (request) => {
    const { id } = parse(episodeParams, request.params);
    const episode = ctx.publish.episode(id);
    if (!episode) notFound(`publish episode not found: ${id}`);
    return episode;
  });

  app.post("/api/publish/episodes", async (request, reply) => {
    const input = parse(createBody, request.body);
    if (input.libraryItemId) {
      const item = ctx.core.library.get(input.libraryItemId);
      if (!item) notFound(`library item not found: ${input.libraryItemId}`);
      const existing = ctx.publishRepo.episodeByLibraryItem(item.id);
      if (existing) {
        const view = ctx.publish.episode(existing.id);
        if (view) return reply.status(200).send(view);
      }
    }
    return reply.status(201).send(
      ctx.publish.createEpisode({
        id: input.id,
        episode: input.episode,
        name: input.name,
        dir: input.dir,
        schedule: input.schedule,
        libraryItemId: input.libraryItemId,
      }),
    );
  });

  app.patch(
    "/api/publish/episodes/:id/tasks/:platform",
    async (request) => {
      const { id, platform } = parse(taskParams, request.params);
      if (!ctx.publishRepo.getEpisode(id))
        notFound(`publish episode not found: ${id}`);
      const body = parse(taskBody, request.body);
      const task = ctx.publish.setTask(id, platform, body.state, body.detail, {
        url: body.url,
        tabId: body.tabId,
        publishedAt: body.publishedAt,
        publishedTitle: body.publishedTitle,
      });
      if (!task) notFound(`publish task not found: ${id}/${platform}`);
      return task;
    },
  );

  app.get("/api/publish/settings", async () => ({
    settings: ctx.publishConfig.get(),
    configured: ctx.publishConfig.isConfigured(),
    legacyConfigPath: ctx.publishConfig.legacyPath(),
    legacyDbPath: ctx.publishConfig.legacyDbPath(),
  }));

  app.put("/api/publish/settings", async (request) => {
    const patch = parse(settingsBody, request.body);
    return { settings: ctx.publishConfig.update(patch) };
  });

  app.post("/api/publish/migrate", async (request) => {
    const body = parse(migrateBody, request.body ?? {});
    return migrateLegacyPublishData({
      sourcePath: ctx.publishConfig.legacyDbPath(),
      target: ctx.publishRepo,
      config: ctx.publishConfig,
      dryRun: body.apply !== true,
    });
  });
}
