import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { PublishSettings } from "./config.js";
import { PublishBridge, openSidePanel } from "./bridge.js";
import { pluginDir } from "./plugin.js";

export const X_ARTICLE_LEAD_MINUTES = 25;

export interface ArticleOptions {
  article: string;
  text?: string;
  video: string;
  schedule: string;
  hubId: string;
}

export function articleAvailable(
  settings: PublishSettings,
): boolean {
  const forced = process.env.MAITIAN_PLUGIN_DIR;
  if (settings.plugin !== "local" && !forced) return false;
  const directory = forced || settings.pluginDir;
  if (typeof directory !== "string" || !directory) return false;
  return fs.existsSync(
    path.join(
      path.resolve(directory),
      "tools",
      "x-article-quote.mjs",
    ),
  );
}

function localDirectory(settings: PublishSettings): string {
  const directory =
    process.env.MAITIAN_PLUGIN_DIR || settings.pluginDir;
  if (typeof directory !== "string" || !directory)
    throw new Error("本地发布助手目录未配置");
  return path.resolve(directory);
}

export function articleArgs(
  settings: PublishSettings,
  options: ArticleOptions & { textFile: string },
): string[] {
  return [
    path.join(
      localDirectory(settings),
      "tools",
      "x-article-quote.mjs",
    ),
    "--draft",
    options.article,
    "--video",
    options.video,
    "--text",
    options.textFile,
    "--at",
    options.schedule,
    "--prep",
    "20",
    "--hub-id",
    options.hubId,
  ];
}

export interface ArticleJob {
  started: boolean;
  logFile: string;
  textFile: string;
  pid?: number;
}

export interface ArticleJobDeps {
  ensureBridge?: () => Promise<void>;
  openPanel?: () => void;
}

/**
 * 启动发布助手仓库里的长文脚本：先在专用 Chrome 里确保开发桥和侧边栏，
 * 再把长文、视频和定时时间交给脚本，由它发长文并在定时点发引用长文的视频帖。
 */
export async function startArticleJob(
  settings: PublishSettings,
  options: ArticleOptions,
  dataDir: string,
  deps: ArticleJobDeps = {},
): Promise<ArticleJob> {
  if (!articleAvailable(settings))
    throw new Error(
      "X 长文模式需要本地插件环境：config.plugin = local，且 pluginDir/tools/x-article-quote.mjs 存在",
    );
  const logDir = path.resolve(dataDir);
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `x-article-${options.hubId}.log`);
  const textFile = path.join(
    logDir,
    `x-article-${options.hubId}.txt`,
  );
  fs.writeFileSync(textFile, options.text ?? "");
  if (deps.ensureBridge) await deps.ensureBridge();
  else await new PublishBridge(settings).ensureBridge();
  if (deps.openPanel) deps.openPanel();
  else openSidePanel(settings);
  const scriptArgs = articleArgs(settings, {
    ...options,
    textFile,
  });
  const mac = process.platform === "darwin";
  const command = mac ? "caffeinate" : process.execPath;
  const args = mac
    ? ["-dims", process.execPath, ...scriptArgs]
    : scriptArgs;
  const out = fs.openSync(logFile, "a");
  try {
    const child = spawn(command, args, {
      cwd: path.resolve(pluginDir(settings)),
      detached: true,
      stdio: ["ignore", out, out],
      env: {
        ...process.env,
        PUBLISH_HUB: path.resolve(logDir, ".."),
      },
    });
    child.unref();
    return {
      started: true,
      logFile,
      textFile,
      pid: child.pid,
    };
  } finally {
    fs.closeSync(out);
  }
}
