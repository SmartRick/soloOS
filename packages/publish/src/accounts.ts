import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { PublishSettings } from "./config.js";

const NAMES: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
};

const absolute = (value: string): string =>
  path.resolve(value.replace(/^~(?=\/|$)/, os.homedir()));

export interface PublishAccountTarget {
  id: string;
  platform: string;
  name: string;
  accountId?: string;
  uid?: string;
  chromePort: number;
  chromeProfile: string;
}

export function publishAccountTargets(
  settings: PublishSettings,
): PublishAccountTarget[] {
  const raw = (settings as Record<string, unknown>).bilibiliAccounts;
  const list = Array.isArray(raw) ? raw : [];
  const defaultPort = settings.chromePort || 9333;
  const defaultProfile = absolute(
    settings.chromeProfile || "~/publish-hub/chrome-profile",
  );
  const disabled = (id: string) =>
    (settings.disabled ?? []).includes(id);
  const targets: PublishAccountTarget[] = [];
  const ids = new Set<string>();
  const ports = new Set([defaultPort]);
  const profiles = new Set([defaultProfile]);
  const uids = new Set<string>();

  for (const [platform, name] of Object.entries(NAMES)) {
    if (disabled(platform)) continue;
    const base = {
      platform,
      name,
      chromePort: defaultPort,
      chromeProfile: defaultProfile,
    };
    if (platform !== "bilibili") {
      targets.push({ id: platform, ...base });
      continue;
    }
    const records = list.some(
      (item) =>
        item &&
        typeof item === "object" &&
        (item as Record<string, unknown>).id === "default",
    )
      ? list
      : [{ id: "default" }, ...list];
    for (const rawRecord of records) {
      if (!rawRecord || typeof rawRecord !== "object")
        throw new Error("B站账号列表无效");
      const record = rawRecord as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id : "";
      if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id) || ids.has(id))
        throw new Error("B站账号标识无效或重复");
      ids.add(id);
      if (record.enabled === false || record.removed) continue;
      const isDefault = id === "default";
      const uid = typeof record.uid === "string" ? record.uid : "";
      if (uid && (!/^[1-9]\d{0,19}$/.test(uid) || uids.has(uid)))
        throw new Error("B站账号 UID 无效或重复");
      if (uid) uids.add(uid);
      const chromePort = isDefault
        ? defaultPort
        : typeof record.chromePort === "number"
          ? record.chromePort
          : 20000 +
            (createHash("sha256").update(id).digest().readUInt16BE(0) %
              30000);
      const chromeProfile = isDefault
        ? defaultProfile
        : absolute(
            typeof record.chromeProfile === "string"
              ? record.chromeProfile
              : `${defaultProfile}-accounts/${id}`,
          );
      if (
        !Number.isInteger(chromePort) ||
        chromePort < 1024 ||
        chromePort > 65535 ||
        (!isDefault &&
          (ports.has(chromePort) || profiles.has(chromeProfile)))
      )
        throw new Error("B站账号端口或登录目录无效或重复");
      ports.add(chromePort);
      profiles.add(chromeProfile);
      const tag =
        typeof record.name === "string" ? record.name.trim() : "";
      targets.push({
        ...base,
        id: isDefault ? platform : `${platform}@${id}`,
        accountId: id,
        uid,
        chromePort,
        chromeProfile,
        name:
          tag && tag !== "默认账号"
            ? `${name} · ${tag}`
            : isDefault
              ? name
              : `${name} · ${id}`,
      });
    }
  }
  return targets;
}
