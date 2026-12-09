import type { PublishRepository } from "@maitian/db";
import type { PublishConfigService } from "./config.js";
import {
  SCHEDULE_MIN,
  nextSlot,
  safeNormalizeSchedules,
  type PublishSchedules,
  type ScheduleRule,
} from "./schedules.js";

export type ScheduleName = keyof PublishSchedules;

interface StoredDeadline {
  signature: string;
  next: number;
}

function attemptKey(_name: ScheduleName): string {
  return "daemonCheckAttempt";
}

function scheduleKey(name: ScheduleName): string {
  return `schedule:${name}`;
}

function parseDeadline(raw: string | null): StoredDeadline | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<StoredDeadline>;
    if (
      typeof data.signature === "string" &&
      typeof data.next === "number" &&
      Number.isFinite(data.next)
    ) {
      return { signature: data.signature, next: data.next };
    }
  } catch {
    // Recompute corrupted schedule deadline.
  }
  return null;
}

export class PublishScheduleRuntime {
  private readonly waiting = new Set<() => void>();
  private stopped = false;

  constructor(
    private readonly repo: PublishRepository,
    private readonly config: PublishConfigService,
  ) {}

  reset(): void {
    this.stopped = false;
  }

  isStopped(): boolean {
    return this.stopped;
  }

  stop(): void {
    this.stopped = true;
    this.notifyScheduleChange();
  }

  notifyScheduleChange(): void {
    const callbacks = [...this.waiting];
    this.waiting.clear();
    for (const wake of callbacks) wake();
  }

  waitUntil(target: number): Promise<void> {
    if (this.stopped) return Promise.resolve();
    const delay = Number.isFinite(target) ? Math.max(0, target - Date.now()) : Infinity;
    if (delay === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | null = null;
      const wake = () => {
        if (timer) clearTimeout(timer);
        timer = null;
        this.waiting.delete(wake);
        resolve();
      };
      this.waiting.add(wake);
      if (Number.isFinite(delay)) {
        // Guard against 32-bit signed setTimeout overflow (~24.8 days).
        const capped = Math.min(delay, 2_000_000_000);
        timer = setTimeout(wake, capped);
        timer.unref?.();
      }
    });
  }

  ruleFor(name: ScheduleName): ScheduleRule {
    return safeNormalizeSchedules(this.config.get().schedules)[name];
  }

  readDeadline(name: ScheduleName, now = Date.now()): StoredDeadline {
    const rule = this.ruleFor(name);
    const signature = JSON.stringify(rule);
    const key = scheduleKey(name);
    const previous = parseDeadline(this.repo.getMeta(key));
    if (previous && previous.signature === signature) {
      return previous;
    }
    const last = Number(this.repo.getMeta("daemonCheckAttempt")) || 0;
    const next =
      rule.mode === "daily"
        ? nextSlot(rule, now - 1)
        : last
          ? nextSlot(rule, last)
          : now;
    const state: StoredDeadline = { signature, next };
    this.repo.setMeta(key, JSON.stringify(state));
    return state;
  }

  async runIfDue<T>(
    name: ScheduleName,
    work: () => Promise<T>,
    now = Date.now(),
  ): Promise<T | null> {
    const key = scheduleKey(name);
    const claim = this.repo.runImmediate(() => {
      const rule = this.ruleFor(name);
      const state = this.readDeadline(name, now);
      if (state.next > now) return null;
      const claimed: StoredDeadline = {
        signature: state.signature,
        next: nextSlot(rule, now),
      };
      const claimedJson = JSON.stringify(claimed);
      this.repo.setMeta(key, claimedJson);
      this.repo.setMeta(attemptKey(name), String(now));
      return { rule, claimed, claimedJson };
    });
    if (!claim) return null;

    try {
      return await work();
    } finally {
      const finished = Date.now();
      if (finished >= claim.claimed.next) {
        const next =
          claim.rule.mode === "daily"
            ? nextSlot(claim.rule, finished)
            : claim.claimed.next +
              (Math.floor(
                (finished - claim.claimed.next) /
                  (claim.rule.minutes * SCHEDULE_MIN),
              ) +
                1) *
                claim.rule.minutes *
                SCHEDULE_MIN;
        try {
          this.repo.compareAndSetMeta(
            key,
            claim.claimedJson,
            JSON.stringify({ signature: claim.claimed.signature, next }),
          );
        } catch {
          // Database may be closing on shutdown.
        }
      }
    }
  }

  async watchSchedule(
    name: ScheduleName,
    enabled: () => boolean,
    work: () => Promise<unknown>,
    reportError: (error: unknown) => void,
  ): Promise<void> {
    while (!this.stopped) {
      try {
        if (!enabled()) {
          await this.waitUntil(Infinity);
          continue;
        }
        const due = this.readDeadline(name).next;
        if (due > Date.now()) {
          await this.waitUntil(due);
          continue;
        }
        await this.runIfDue(name, () =>
          Promise.resolve().then(work).catch(reportError),
        );
      } catch (error) {
        if (this.stopped) break;
        reportError(error);
        await this.waitUntil(Date.now() + SCHEDULE_MIN);
      }
    }
  }
}
