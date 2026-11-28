import { fork, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import type { FastifyInstance } from "fastify";
import { REPO_ROOT } from "./config.js";

const ENDPOINTS = new Map([
  ...["overview", "episode", "account-traffic", "integrations", "integrations/feishu", "integrations/site", "integrations/feishu/test", "integrations/site/test", "platform-toggle", "action", "bilibili-accounts", "session", "widget-info", "widget", "widget/code", "widget/img"].map((name) => [name, `/api/${name}`] as const),
  ["cover", "/cover"], ["shot", "/shot"], ["site-logo", "/site-logo"],
]);

type OperationsStatusCode =
  | "ready"
  | "not_configured"
  | "demo_prepare_failed"
  | "worker_failed"
  | "stopped";

interface OperationsStatus {
  available: boolean;
  demo: boolean;
  code: OperationsStatusCode;
  message: string;
}

// The publishing process exposes data/actions only. The workspace bundles the
// original templates, styles and interactions without standalone HTML routes.
export async function registerOperations(app: FastifyInstance, options: { demo?: boolean } = {}): Promise<void> {
  let prepareError = "";
  if (options.demo) {
    try { await promisify(execFile)(process.execPath, [path.join(REPO_ROOT, "src/demo.mjs"), "--prepare"], { cwd: REPO_ROOT, windowsHide: true, timeout: 20_000 }); }
    catch { prepareError = "运营演示数据准备失败，请重启服务重试。"; }
  }
  const configured = process.env.MAITIAN_OPERATIONS_CONFIG || process.env.MAITIAN_CONFIG;
  const configPath = options.demo ? path.join(REPO_ROOT, "demo/config.json") : path.resolve(REPO_ROOT, configured || "config.json");
  const status: OperationsStatus = {
    available: false,
    demo: Boolean(options.demo),
    code: prepareError ? "demo_prepare_failed" : "not_configured",
    message: prepareError,
  };
  let worker: ChildProcess | undefined;
  let upstream = "";
  app.get("/api/operations/status", async () => status);
  app.addHook("onClose", async () => {
    if (!worker || worker.exitCode !== null) return;
    const child = worker;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => { child.kill(); resolve(); }, 2000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      if (child.connected) child.disconnect(); else child.kill();
    });
  });
  if (!prepareError && fs.existsSync(configPath)) {
    try {
      const port = await new Promise<number>((resolve, reject) => {
        worker = fork(path.join(REPO_ROOT, "src/operations-worker.mjs"), [], {
          cwd: REPO_ROOT, execArgv: [], windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"],
          env: { ...process.env, MAITIAN_CONFIG: configPath,
            MAITIAN_DB: options.demo ? path.join(REPO_ROOT, "demo/hub.db") : process.env.MAITIAN_OPERATIONS_DB || path.join(REPO_ROOT, "data/hub.db"),
            MAITIAN_API_ONLY: "1", MAITIAN_WIDGET_PATH: "/api/operations/widget", MAITIAN_DEMO: options.demo ? "1" : "0" },
        });
        const timer = setTimeout(() => { worker?.kill(); reject(new Error("运营数据服务启动超时")); }, 10_000);
        worker.once("error", (error) => { clearTimeout(timer); reject(error); });
        worker.once("exit", () => { clearTimeout(timer); status.available = false; status.code = "stopped"; status.message = "运营数据服务已停止"; reject(new Error(status.message)); });
        worker.on("message", (value: unknown) => {
          if (value && typeof value === "object" && "port" in value && typeof value.port === "number") { clearTimeout(timer); resolve(value.port); }
        });
        worker.stderr?.on("data", (data: Buffer) => app.log.debug({ operations: data.toString() }, "operations data"));
      });
      upstream = `http://127.0.0.1:${port}`;
      status.available = true;
      status.code = "ready";
      status.message = "";
    } catch {
      status.code = "worker_failed";
      status.message = "无法启动运营数据服务，请检查发布配置。";
    }
  } else if (!status.message) {
    status.code = options.demo ? "demo_prepare_failed" : "not_configured";
    status.message = options.demo
      ? "运营演示数据尚未准备好，请重启服务重试。"
      : "尚未连接发布配置。请先运行 node src/init.mjs 生成 config.json（发布运营使用独立的 data/hub.db）；开发演示可使用 pnpm dev。";
  }

  app.route({ method: ["GET", "POST"], url: "/api/operations/*", handler: async (request, reply) => {
    const name = (request.params as { "*": string })["*"];
    const target = ENDPOINTS.get(name);
    if (!target) return reply.code(404).send({ message: "接口不存在" });
    if (!status.available)
      return reply.code(503).send({
        code: status.code,
        demo: status.demo,
        message: status.message,
      });
    const headers: Record<string, string> = { host: request.headers.host ?? "localhost" };
    for (const key of ["cookie", "origin", "sec-fetch-site", "x-forwarded-proto", "cf-visitor", "cf-access-jwt-assertion"]) {
      const value = request.headers[key]; if (typeof value === "string") headers[key] = value;
    }
    if (options.demo) headers.cookie = "mt_key=demo";
    const query = request.url.includes("?") ? request.url.slice(request.url.indexOf("?")) : "";
    const body = request.method === "POST" ? JSON.stringify(request.body ?? {}) : undefined;
    if (body) headers["content-type"] = "application/json";
    // Node fetch rewrites Host to the upstream port. The original handlers need
    // the browser's Host for same-origin writes and public widget URLs.
    const response = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const outgoing = http.request(`${upstream}${target}${query}`, { method: request.method, headers, signal: AbortSignal.timeout(30_000) }, (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
        incoming.on("error", reject);
        incoming.on("end", () => resolve({ status: incoming.statusCode ?? 502, headers: incoming.headers, body: Buffer.concat(chunks) }));
      });
      outgoing.on("error", reject);
      outgoing.end(body);
    });
    if (response.status >= 300 && response.status < 400) return reply.code(401).send({ message: "请输入运营工作台的访问口令" });
    const cookie = response.headers["set-cookie"]; if (cookie) reply.header("set-cookie", cookie);
    reply.code(response.status).type(response.headers["content-type"] ?? "application/json").header("cache-control", "no-store");
    return reply.send(response.body);
  } });
}
