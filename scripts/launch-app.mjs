#!/usr/bin/env node
/**
 * 麦田 APP 一键启动器。
 *
 * 用法：
 *   node scripts/launch-app.mjs            生产模式：必要时构建，启动 8790，就绪后打开浏览器
 *   node scripts/launch-app.mjs --dev      开发模式：API 8790 + Web 5173，就绪后打开浏览器
 *   node scripts/launch-app.mjs --build    强制重新构建后再启动
 *   node scripts/launch-app.mjs --no-open  只启动，不自动打开浏览器
 *   node scripts/launch-app.mjs --help     查看帮助
 *
 * 在 VS Code 里直接运行任务「麦田：一键启动 APP」即可，不需要手敲命令。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);

const DEV = argv.includes("--dev");
const FORCE_BUILD = argv.includes("--build") || argv.includes("-b");
const NO_OPEN = argv.includes("--no-open");
const HELP = argv.includes("--help") || argv.includes("-h");

const API_PORT = Number(process.env.PORT || 8790);
const WEB_PORT = 5173;
const APP_URL = `http://127.0.0.1:${API_PORT}/`;
const WEB_URL = `http://127.0.0.1:${WEB_PORT}/`;
const HEALTH_URL = `http://127.0.0.1:${API_PORT}/api/health`;

const SERVER_ARTIFACT = path.join(ROOT, "apps", "server", "dist", "index.js");
const WEB_ARTIFACT = path.join(ROOT, "apps", "web", "dist", "index.html");
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "test",
  "tests",
  "__tests__",
  "coverage",
  "data",
  "demo",
]);

let running = null;
let shuttingDown = false;

function log(message) {
  console.log(`[麦田] ${message}`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function printHelp() {
  console.log(`麦田 APP 一键启动器

  node scripts/launch-app.mjs            生产模式（默认）
  node scripts/launch-app.mjs --dev      开发模式（热更新）
  node scripts/launch-app.mjs --build    强制重新构建后启动
  node scripts/launch-app.mjs --no-open  不自动打开浏览器
  node scripts/launch-app.mjs --help     显示帮助

环境变量：
  PORT                                   生产模式端口，默认 8790
  MAITIAN_APP_BUILD_TIMEOUT_MS           等待应用就绪的超时，默认 60000
`);
}

function checkNode() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 5)) {
    throw new Error(
      `Node.js ${process.versions.node} 太旧，需要 22.5+。`,
    );
  }
}

function hasCommand(commandLine) {
  const result = spawnSync(commandLine, {
    cwd: ROOT,
    stdio: "ignore",
    shell: true,
  });
  return result.status === 0;
}

function ensurePnpm() {
  if (!hasCommand("pnpm --version")) {
    throw new Error(
      "未找到 pnpm。可先运行 corepack enable，或 npm i -g pnpm 后重试。",
    );
  }
}

function ensureDependencies() {
  if (fs.existsSync(path.join(ROOT, "node_modules"))) return;
  log("首次启动，安装依赖...");
  return run("pnpm install");
}

function run(commandLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandLine, {
      cwd: ROOT,
      stdio: "inherit",
      shell: true,
      env: process.env,
    });
    child.on("error", (error) => {
      reject(new Error(`无法运行 ${commandLine}：${error.message}`));
    });
    child.on("exit", (code, signal) => {
      if (signal) reject(new Error(`${commandLine} 被 ${signal} 终止。`));
      else if (code !== 0)
        reject(new Error(`${commandLine} 退出码 ${code}。`));
      else resolve();
    });
  });
}

function newestMtime(target, seen = new Set()) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return 0;
  }
  if (stat.isFile()) return stat.mtimeMs;
  if (!stat.isDirectory()) return 0;

  const real = fs.realpathSync(target);
  if (seen.has(real)) return 0;
  seen.add(real);

  let newest = 0;
  for (const name of fs.readdirSync(target)) {
    if (SKIP_DIRS.has(name)) continue;
    newest = Math.max(
      newest,
      newestMtime(path.join(target, name), seen),
    );
  }
  return newest;
}

function workspaceDirs() {
  const dirs = [];
  for (const group of ["apps", "packages"]) {
    const base = path.join(ROOT, group);
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, {
      withFileTypes: true,
    })) {
      if (entry.isDirectory())
        dirs.push(path.join(base, entry.name));
    }
  }
  return dirs;
}

function needsBuild() {
  if (
    !fs.existsSync(SERVER_ARTIFACT) ||
    !fs.existsSync(WEB_ARTIFACT)
  ) {
    log("还没有构建产物。");
    return true;
  }

  const built = Math.min(
    fs.statSync(SERVER_ARTIFACT).mtimeMs,
    fs.statSync(WEB_ARTIFACT).mtimeMs,
  );
  const targets = [
    ...workspaceDirs(),
    path.join(ROOT, "package.json"),
    path.join(ROOT, "pnpm-lock.yaml"),
    path.join(ROOT, "tsconfig.base.json"),
  ];
  return targets.some(
    (target) => fs.existsSync(target) && newestMtime(target) > built,
  );
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({
      host: "127.0.0.1",
      port,
    });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function isUp(url, { strict = false } = {}) {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(1500),
    });
    return strict
      ? response.ok
      : response.status < 500;
  } catch {
    return false;
  }
}

async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await delay(400);
  }
  log(`${label} 在 ${Math.round(timeoutMs / 1000)} 秒内没有就绪。`);
  return false;
}

function openBrowser(url) {
  if (NO_OPEN) {
    log(`浏览器未自动打开（--no-open）：${url}`);
    return;
  }
  let command;
  let commandArgs;
  const extraOpts = {};
  if (process.platform === "win32") {
    const escaped = String(url).replace(/[&|^<>%]/g, (ch) => `^${ch}`);
    command = "cmd.exe";
    commandArgs = ["/c", "start", '""', escaped];
    extraOpts.windowsVerbatimArguments = true;
  } else if (process.platform === "darwin") {
    command = "open";
    commandArgs = [url];
  } else {
    command = "xdg-open";
    commandArgs = [url];
  }
  try {
    const child = spawn(command, commandArgs, {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
      ...extraOpts,
    });
    child.on("error", () => log(`请手动打开：${url}`));
    child.unref();
  } catch {
    log(`请手动打开：${url}`);
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (running && running.pid) {
    if (process.platform === "win32") {
      spawnSync(
        "taskkill",
        ["/pid", String(running.pid), "/T", "/F"],
        { stdio: "ignore" },
      );
    } else {
      running.kill("SIGTERM");
    }
  }
  process.exit(code);
}

function start(commandLine) {
  log(`启动：${commandLine}`);
  running = spawn(commandLine, {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
    env: process.env,
  });
  running.on("error", (error) => {
    log(`启动失败：${error.message}`);
    shutdown(1);
  });
  running.on("exit", (code, signal) => {
    if (shuttingDown) return;
    if (!code) {
      log("应用已停止。");
      process.exit(0);
    }
    log(`应用异常退出（${signal ?? code}）。`);
    process.exit(code ?? 1);
  });
}

async function startProduction() {
  log(`生产模式：${APP_URL}`);

  if (await isUp(HEALTH_URL, { strict: true })) {
    log("麦田已经在运行，直接打开。");
    openBrowser(APP_URL);
    return;
  }
  if (await portInUse(API_PORT)) {
    throw new Error(
      `端口 ${API_PORT} 被其他程序占用，但不是麦田。请先关闭占用进程，或设置 PORT 换一个端口。`,
    );
  }

  ensurePnpm();
  await ensureDependencies();

  if (FORCE_BUILD) {
    log("按要求重新构建...");
    await run("pnpm build");
    log("构建完成。");
  } else if (needsBuild()) {
    log("检测到源码比构建产物新，先构建...");
    await run("pnpm build");
    log("构建完成。");
  } else {
    log("构建产物是最新的，跳过构建（加 --build 可强制重建）。");
  }

  start("pnpm start");

  const timeout = Number(
    process.env.MAITIAN_APP_BUILD_TIMEOUT_MS || 60000,
  );
  const ready = await waitFor(
    () => isUp(HEALTH_URL, { strict: true }),
    timeout,
    "API",
  );
  if (!ready) shutdown(1);

  log(`应用已启动：${APP_URL}`);
  openBrowser(APP_URL);
}

async function startDevelopment() {
  log(`开发模式：Web ${WEB_URL} / API ${HEALTH_URL}`);

  const webUp = await isUp(WEB_URL);
  const apiUp = await isUp(HEALTH_URL, { strict: true });
  if (webUp && apiUp) {
    log("开发环境已经在运行，直接打开。");
    openBrowser(WEB_URL);
    return;
  }
  if (
    webUp ||
    apiUp ||
    (await portInUse(WEB_PORT)) ||
    (await portInUse(API_PORT))
  ) {
    throw new Error(
      "端口 5173 / 8790 被占用，但开发环境没有完整运行。请先关闭占用进程后重试。",
    );
  }

  ensurePnpm();
  await ensureDependencies();

  start("pnpm dev");

  const timeout = Number(
    process.env.MAITIAN_APP_BUILD_TIMEOUT_MS || 90000,
  );
  const ready = await waitFor(
    async () =>
      (await isUp(HEALTH_URL, { strict: true })) &&
      (await isUp(WEB_URL)),
    timeout,
    "开发环境",
  );
  if (!ready) shutdown(1);

  log(`开发环境已启动：${WEB_URL}`);
  openBrowser(WEB_URL);
}

async function main() {
  if (HELP) {
    printHelp();
    return;
  }
  checkNode();
  if (DEV) await startDevelopment();
  else await startProduction();
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

main().catch((error) => {
  console.error(`\n[麦田] ${error.message}`);
  shutdown(1);
});
