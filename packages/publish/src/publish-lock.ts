import { randomUUID } from "node:crypto";
import type { PublishRepository } from "@maitian/db";

export const PUBLISH_LOCK_TTL_MS = 3 * 60 * 1000;

export const publishLockKey = (episodeId: string): string =>
  `publishLock:${episodeId}`;

export interface PublishLockRecord {
  owner: string;
  pid: number;
  until: number;
}

export class PublishLockError extends Error {
  readonly code = "PUBLISH_LOCKED";
  constructor(message: string) {
    super(message);
    this.name = "PublishLockError";
  }
}

export function pidAlive(pid: unknown): boolean {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

function parseLock(raw: string | null): PublishLockRecord | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<PublishLockRecord>;
    if (
      typeof data.owner === "string" &&
      data.owner &&
      typeof data.pid === "number" &&
      typeof data.until === "number"
    ) {
      return { owner: data.owner, pid: data.pid, until: data.until };
    }
  } catch {
    // Corrupted lock record is treated as expired.
  }
  return null;
}

export function acquirePublishLock(
  repo: PublishRepository,
  episodeId: string,
  options: {
    ttl?: number;
    owner?: string;
    pid?: number;
    now?: number;
  } = {},
): PublishLockRecord {
  if (!episodeId) throw new Error("发布锁缺少期数 id");
  const ttl = options.ttl ?? PUBLISH_LOCK_TTL_MS;
  const owner = options.owner ?? randomUUID();
  const pid = options.pid ?? process.pid;
  const now = options.now ?? Date.now();
  const key = publishLockKey(episodeId);

  return repo.runImmediate(() => {
    const cur = parseLock(repo.getMeta(key));
    if (cur && cur.owner !== owner && cur.until > now && pidAlive(cur.pid)) {
      throw new PublishLockError("这一期正在别的任务里发布，这次没有上传");
    }
    const next: PublishLockRecord = { owner, pid, until: now + ttl };
    repo.setMeta(key, JSON.stringify(next));
    return next;
  });
}

export function renewPublishLock(
  repo: PublishRepository,
  episodeId: string,
  owner: string,
  options: { ttl?: number; now?: number } = {},
): PublishLockRecord {
  const ttl = options.ttl ?? PUBLISH_LOCK_TTL_MS;
  const now = options.now ?? Date.now();
  const key = publishLockKey(episodeId);

  return repo.runImmediate(() => {
    const cur = parseLock(repo.getMeta(key));
    if (!cur || cur.owner !== owner || cur.until <= now) {
      throw new PublishLockError("发布锁已过期或被接替，已停止继续上传");
    }
    const next: PublishLockRecord = {
      ...cur,
      pid: process.pid,
      until: now + ttl,
    };
    repo.setMeta(key, JSON.stringify(next));
    return next;
  });
}

export function releasePublishLock(
  repo: PublishRepository,
  episodeId: string,
  owner: string,
): void {
  const key = publishLockKey(episodeId);
  repo.runImmediate(() => {
    const cur = parseLock(repo.getMeta(key));
    if (cur && cur.owner === owner) {
      repo.setMeta(key, "");
    }
  });
}

export interface HeldPublishLock {
  owner: string;
  touch(): PublishLockRecord;
  release(): void;
}

export function holdPublishLock(
  repo: PublishRepository,
  episodeId: string,
  options: {
    ttl?: number;
    owner?: string;
    pid?: number;
    onLost?: (error: Error) => void;
  } = {},
): HeldPublishLock {
  const ttl = options.ttl ?? PUBLISH_LOCK_TTL_MS;
  const acquired = acquirePublishLock(repo, episodeId, {
    ttl,
    owner: options.owner,
    pid: options.pid,
  });
  const beat = Math.min(60_000, Math.max(250, Math.floor(ttl / 3)));
  let released = false;
  const timer = setInterval(() => {
    if (released) return;
    try {
      renewPublishLock(repo, episodeId, acquired.owner, { ttl });
    } catch (error) {
      clearInterval(timer);
      options.onLost?.(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }, beat);
  timer.unref?.();

  return {
    owner: acquired.owner,
    touch() {
      return renewPublishLock(repo, episodeId, acquired.owner, { ttl });
    },
    release() {
      if (released) return;
      released = true;
      clearInterval(timer);
      try {
        releasePublishLock(repo, episodeId, acquired.owner);
      } catch {
        // Ignore release errors when database is closing.
      }
    },
  };
}
