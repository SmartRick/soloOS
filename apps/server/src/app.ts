import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import { ZodError } from "zod";
import { DataXApiError, DataXBudgetError, DataXConfigError } from "@maitian/datax";
import {
  ArchiveNotesError,
  InvalidScheduleError,
  PublishLockError,
  ScheduleConflictError,
} from "@maitian/publish";
import {
  hasAuthConfigured,
  isLoopbackRequest,
  isPublicBypassPath,
  isRequestAuthorized,
  sendUnauthorized,
} from "./auth.js";
import type { AppContext } from "./context.js";
import { HttpError } from "./http.js";
import { registerPersonaRoutes } from "./routes/personas.js";
import { registerBenchmarkRoutes } from "./routes/benchmarks.js";
import { registerArchiveRoutes } from "./routes/archive.js";
import { registerLibraryRoutes } from "./routes/library.js";
import { registerAgentRoutes } from "./routes/agent.js";
import { registerIntelRoutes } from "./routes/intel.js";
import { registerMediaRoutes } from "./routes/media.js";
import { REPO_ROOT } from "./config.js";
import { registerConversationRoutes } from "./routes/conversations.js";
import { registerContentRoutes } from "./routes/content.js";
import { registerMcpRoute } from "./routes/mcp.js";
import { registerJobRoutes } from "./routes/jobs.js";
import { registerAttachmentRoutes } from "./routes/attachments.js";
import { registerScheduleRoutes } from "./routes/schedules.js";
import { registerPublishRoutes } from "./routes/publish.js";

export async function createApp(ctx: AppContext): Promise<FastifyInstance> {
  const logFile = process.env.MAITIAN_LOG_FILE?.trim();
  const loggerStream = logFile
    ? {
        write(chunk: string) {
          const safe = chunk.replace(/(\?key=)[^&#\s"]+/g, "$1[已隐藏]");
          process.stdout.write(safe);
        },
      }
    : undefined;
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      redact: ["req.url", "req.headers.authorization", "req.headers.cookie"],
      ...(loggerStream ? { stream: loggerStream } : {}),
    },
    bodyLimit: 16 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: ctx.config.webOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  await app.register(multipart, {
    limits: {
      fileSize: 4 * 1024 * 1024 * 1024, // 4 GB for full video uploads streamed to disk
      files: 6,
      fields: 20,
    },
  });

  app.addHook("onClose", async () => {
    ctx.activeRuns.dispose();
  });

  app.addHook("onRequest", async (request, reply) => {
    if (request.method === "OPTIONS") return;
    const url = new URL(request.url, "http://127.0.0.1");
    if (isPublicBypassPath(url.pathname)) return;
    const web = ctx.publishConfig.get().web;
    if (hasAuthConfigured(web)) {
      const auth = await isRequestAuthorized(request, web);
      if (!auth.ok) {
        return sendUnauthorized(request, reply);
      }
      if (auth.viaQueryKey && !url.pathname.startsWith("/api/")) {
        const isHttps =
          request.headers["x-forwarded-proto"] === "https" ||
          /https/i.test(String(request.headers["cf-visitor"] ?? ""));
        url.searchParams.delete("key");
        const location = `${url.pathname}${url.search}`;
        reply.header(
          "set-cookie",
          `mt_key=${encodeURIComponent(auth.viaQueryKey)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${isHttps ? "; Secure" : ""}`,
        );
        return reply.redirect(location || "/", 302);
      }
      return;
    }
    // 未配置口令/Cloudflare Access 时，拒绝非本机回环请求访问（fail-closed）
    if (!isLoopbackRequest(request)) {
      return sendUnauthorized(
        request,
        reply,
        "远程访问前请先在本机系统设置中配置访问口令（web.key）或 Cloudflare Access",
      );
    }
  });

  app.get("/manifest.webmanifest", async (_request, reply) => {
    const name = ctx.publishConfig.get().name || "麦田";
    return reply.type("application/manifest+json").send({
      name,
      short_name: name,
      start_url: "/",
      display: "standalone",
      background_color: "#f5f5f7",
      theme_color: "#f5f5f7",
      icons: [{ src: "/brand/maitian.png", sizes: "512x512", type: "image/png" }],
    });
  });

  app.get("/api/health", async () => ({
    ok: true,
    demo: ctx.config.demo,
    dataxConfigured: ctx.config.demo || ctx.datax.configured,
    agentConfigured: ctx.config.demo || ctx.agent.configured,
    personas: ctx.core.personas.list().length,
    dataDir: ctx.config.dataDir,
    mcp: {
      url: "/mcp",
      tokenRequired: Boolean(ctx.config.mcp.token),
    },
    time: new Date().toISOString(),
  }));

  registerPersonaRoutes(app, ctx);
  registerBenchmarkRoutes(app, ctx);
  registerArchiveRoutes(app, ctx);
  registerLibraryRoutes(app, ctx);
  registerAgentRoutes(app, ctx);
  registerIntelRoutes(app, ctx);
  registerMediaRoutes(app, ctx);
  registerConversationRoutes(app, ctx);
  registerContentRoutes(app, ctx);
  registerJobRoutes(app, ctx);
  registerAttachmentRoutes(app, ctx);
  registerScheduleRoutes(app, ctx);
  registerPublishRoutes(app, ctx);
  registerMcpRoute(app, ctx);
  const webDist = path.join(REPO_ROOT, "apps", "web", "dist");
  const webIndex = path.join(webDist, "index.html");
  if (fs.existsSync(webIndex)) {
    await app.register(fastifyStatic, { root: webDist, prefix: "/" });
    app.setNotFoundHandler((request, reply) => {
      const urlPath = request.url.split("?")[0] || "/";
      if (
        request.method === "GET" &&
        !urlPath.startsWith("/api/") &&
        urlPath !== "/api" &&
        !urlPath.startsWith("/mcp") &&
        !path.extname(urlPath)
      ) {
        return reply
          .header("cache-control", "no-cache")
          .type("text/html; charset=utf-8")
          .send(fs.readFileSync(webIndex, "utf8"));
      }
      return reply.status(404).send({
        error: "Not Found",
        message: `Route ${request.method}:${request.url} not found`,
        statusCode: 404,
      });
    });
  }

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({
        error: "request_failed",
        message: error.message,
        details: error.details,
      });
    }
    if (
      error instanceof PublishLockError ||
      (error as { code?: string })?.code === "PUBLISH_LOCKED"
    ) {
      return reply.status(409).send({
        error: "publish_locked",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    if (error instanceof ScheduleConflictError) {
      return reply.status(409).send({
        error: error.message,
        message: error.message,
      });
    }
    if (error instanceof InvalidScheduleError) {
      return reply.status(400).send({
        error: error.message,
        message: error.message,
      });
    }
    if (error instanceof ArchiveNotesError) {
      return reply.status(error.statusCode).send({
        error: error.message,
        message: error.message,
      });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "validation_failed",
        message: "请求参数不合法",
        details: error.issues,
      });
    }
    if (error instanceof DataXConfigError) {
      return reply.status(503).send({
        error: "datax_not_configured",
        message: "未配置 DATAXAPI_API_KEY，无法调用 DataXAPI",
      });
    }
    if (error instanceof DataXBudgetError) {
      return reply.status(429).send({
        error: "datax_budget_exceeded",
        message: error.message,
      });
    }
    if (error instanceof DataXApiError) {
      return reply.status(502).send({
        error: "datax_api_error",
        message: error.message,
        details: { code: error.options.code, httpStatus: error.options.httpStatus, requestId: error.options.requestId },
      });
    }
    app.log.error(error);
    return reply.status(500).send({
      error: "internal_error",
      message: error instanceof Error ? error.message : "internal error",
    });
  });

  return app;
}
