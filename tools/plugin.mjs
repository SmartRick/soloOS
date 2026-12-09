// 麦田发布助手（各平台填写引擎）在哪：
//   默认用专用 Chrome 里从 Chrome 应用商店装的那份。Chrome 会自动更新它，麦田每次发布读最新版本的代码。
//   开发时可用 MAITIAN_PLUGIN_DIR 指向本地插件目录，或在系统设置中配置 pluginDir。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STORE_ID = 'eaaipbilkhibicihiollecmbpneikpnj';
export const STORE_URL = `https://chromewebstore.google.com/detail/${STORE_ID}`;

function readConfig() {
  const dataDir = process.env.MAITIAN_DATA_DIR
    ? path.resolve(REPO_ROOT, process.env.MAITIAN_DATA_DIR)
    : path.join(REPO_ROOT, 'data');
  const database = process.env.MAITIAN_DB || path.join(dataDir, 'maitian.db');
  try {
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      const row = db
        .prepare(
          "SELECT value FROM publish_settings WHERE key='publish.config'",
        )
        .get();
      return row?.value ? JSON.parse(row.value) : {};
    } finally {
      db.close();
    }
  } catch {
    return {};
  }
}

const config = readConfig();

function profileDir() {
  const raw =
    process.env.MAITIAN_CHROME_PROFILE ||
    config.chromeProfile ||
    '~/publish-hub/chrome-profile';
  return path.resolve(raw.replace(/^~(?=\/|$)/, os.homedir()));
}

const ver = (value) => value.split(/[._]/).map(Number);
const newer = (a, b) => {
  const left = ver(a);
  const right = ver(b);
  for (let index = 0; index < Math.max(left.length, right.length); index++)
    if ((left[index] || 0) !== (right[index] || 0))
      return (left[index] || 0) - (right[index] || 0);
  return 0;
};
const usable = (directory) =>
  Boolean(
    directory &&
      fs.existsSync(path.join(directory, 'lib', 'publish.js')),
  );

export function storeDir() {
  const base = path.join(
    profileDir(),
    'Default',
    'Extensions',
    STORE_ID,
  );
  let directories = [];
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
      .find(usable) || null
  );
}

function versionOf(directory) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'),
    ).version;
  } catch {
    return null;
  }
}

// 返回 { source: 'store' | 'local' | null, dir, version }
export function pluginInfo() {
  const forced = process.env.MAITIAN_PLUGIN_DIR;
  const localDirectory = forced || config.pluginDir;
  const local = usable(localDirectory) ? localDirectory : null;
  if (forced || config.plugin === 'local')
    return local
      ? { source: 'local', dir: local, version: versionOf(local) }
      : { source: null };
  const store = storeDir();
  if (store)
    return { source: 'store', dir: store, version: versionOf(store) };
  return local
    ? { source: 'local', dir: local, version: versionOf(local) }
    : { source: null };
}

export function pluginDir() {
  const info = pluginInfo();
  if (!info.dir)
    throw new Error(
      `还没装麦田发布助手：在打开的专用 Chrome 里从应用商店点「添加至 Chrome」（${STORE_URL}）`,
    );
  return info.dir;
}
