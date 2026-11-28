import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import { ZodError } from "zod";
import { DataXApiError, DataXBudgetError, DataXConfigError } from "@maitian/datax";
import type { AppContext } from "./context.js";
import { HttpError } from "./http.js";
import { registerPersonaRoutes } from "./routes/personas.js";
import { registerBenchmarkRoutes } from "./routes/benchmarks.js";
import { registerArchiveRoutes } from "./routes/archive.js";
import { registerLibraryRoutes } from "./routes/library.js";
import { registerAgentRoutes } from "./routes/agent.js";
import { registerIntelRoutes } from "./routes/intel.js";
import { registerMediaRoutes } from "./routes/media.js";
import { registerOperations } from "./operations.js";
import { REPO_ROOT } from "./config.js";
import { registerConversationRoutes } from "./routes/conversations.js";
import { registerContentRoutes } from "./routes/content.js";
import { registerMcpRoute } from "./routes/mcp.js";
import { registerJobRoutes } from "./routes/jobs.js";
import { registerAttachmentRoutes } from "./routes/attachments.js";
import { registerScheduleRoutes } from "./routes/schedules.js";
import { registerPublishRoutes } from "./routes/publish.js";

export async function createApp(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      redact: ["req.url", "req.headers.authorization", "req.headers.cookie"],
    },
    bodyLimit: 16 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: ctx.config.webOrigins,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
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
  await registerOperations(app, { demo: ctx.config.demo });

  const webDist = path.join(REPO_ROOT, "apps", "web", "dist");
  if (fs.existsSync(path.join(webDist, "index.html"))) {
    await app.register(fastifyStatic, { root: webDist, prefix: "/" });
  }

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({
        error: "request_failed",
        message: error.message,
        details: error.details,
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
