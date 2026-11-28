import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PublishSettings } from "./config.js";

export const STORE_ID = "eaaipbilkhibicihiollecmbpneikpnj";
export const STORE_URL = `https://chromewebstore.google.com/detail/${STORE_ID}`;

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

export function pluginDir(settings: PublishSettings): string {
  const info = pluginInfo(settings);
  if (!info.dir)
    throw new Error(
      `还没装麦田发布助手：在专用 Chrome 里从应用商店添加（${STORE_URL}），装好后重试`,
    );
  return info.dir;
}
