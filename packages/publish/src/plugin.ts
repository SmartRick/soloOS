import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PublishSettings } from "./config.js";

export const STORE_ID = "eaaipbilkhibicihiollecmbpneikpnj";
export const STORE_URL = `https://chromewebstore.google.com/detail/${STORE_ID}`;
export const PLUGIN_MISSING_CODE = "MAITIAN_PLUGIN_MISSING";

const versionParts = (value: string): number[] =>
  value.split(/[._]/).map(Number);

const newer = (a: string, b: string): number => {
  const left = versionParts(a);
  const right = versionParts(b);
  for (
    let index = 0;
    index < Math.max(left.length, right.length);
    index++
  ) {
    const difference =
      (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
};

const usable = (directory: string | null | undefined): boolean =>
  Boolean(
    directory &&
      fs.existsSync(path.join(directory, "lib", "publish.js")),
  );

const profileOf = (settings: Partial<PublishSettings>): string =>
  path.resolve(
    (settings.chromeProfile || "~/publish-hub/chrome-profile").replace(
      /^~(?=\/|$)/,
      os.homedir(),
    ),
  );

function storeDirectory(
  settings: PublishSettings,
): string | null {
  const base = path.join(
    profileOf(settings),
    "Default",
    "Extensions",
    STORE_ID,
  );
  let directories: string[] = [];
  try {
    directories = fs
      .readdirSync(base)
      .filter((name) => /^\d+(\.\d+)*_\d+$/.test(name));
  } catch {
    return null;
  }
  return (
    directories
      .sort(newer)
      .reverse()
      .map((name) => path.join(base, name))
      .find(usable) ?? null
  );
}

function versionOf(directory: string | null): string | null {
  if (!directory) return null;
  try {
    return String(
      JSON.parse(
        fs.readFileSync(
          path.join(directory, "manifest.json"),
          "utf8",
        ),
      ).version ?? "",
    );
  } catch {
    return null;
  }
}

export interface PluginInfo {
  source: "store" | "local" | null;
  dir?: string;
  version?: string | null;
}

export function pluginInfo(
  settings: PublishSettings,
): PluginInfo {
  const forced = process.env.MAITIAN_PLUGIN_DIR;
  const candidate = forced || settings.pluginDir;
  const local = candidate && usable(candidate) ? candidate : null;
  if (forced || settings.plugin === "local")
    return local
      ? { source: "local", dir: local, version: versionOf(local) }
      : { source: null };
  const store = storeDirectory(settings);
  if (store)
    return {
      source: "store",
      dir: store,
      version: versionOf(store),
    };
  return local
    ? { source: "local", dir: local, version: versionOf(local) }
    : { source: null };
}

export interface WorkspacePluginInfo {
  dir: string;
  version: string | null;
  kind: "dist" | "src";
}

/**
 * 探测仓库内置的自研浏览器插件目录（apps/extension/dist 优先，其次 apps/extension/src）。
 * 仅用于状态展示与一键启用，不会隐式覆盖未配置时的 pluginInfo() 返回值。
 */
export function workspacePluginInfo(
  startDir?: string,
): WorkspacePluginInfo | null {
  const roots: string[] = [];
  const addAncestors = (dir: string) => {
    let cursor = path.resolve(dir);
    for (let depth = 0; depth < 6; depth++) {
      if (!roots.includes(cursor)) roots.push(cursor);
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  };
  if (startDir) addAncestors(startDir);
  addAncestors(process.cwd());
  try {
    addAncestors(path.dirname(fileURLToPath(import.meta.url)));
  } catch {
    // Ignore non-file URL environments
  }
  for (const root of roots) {
    const distDir = path.join(root, "apps", "extension", "dist");
    if (usable(distDir)) {
      return { dir: distDir, version: versionOf(distDir), kind: "dist" };
    }
    const srcDir = path.join(root, "apps", "extension", "src");
    if (usable(srcDir)) {
      return { dir: srcDir, version: versionOf(srcDir), kind: "src" };
    }
  }
  return null;
}

export function pluginDir(settings: PublishSettings): string {
  const info = pluginInfo(settings);
  if (!info.dir)
    throw new Error(
      `尚未启用麦田发布助手：请前往「系统与集成 → 浏览器与发布助手」一键启用内置插件，或在专用 Chrome 中从应用商店添加（${STORE_URL}）后重试`,
    );
  return info.dir;
}
