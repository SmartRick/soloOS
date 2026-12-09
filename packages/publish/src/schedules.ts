export type ScheduleRule =
  | { mode: "interval"; minutes: number }
  | { mode: "daily"; times: string[] };

export interface PublishSchedules {
  daemon: ScheduleRule;
}

export const SCHEDULE_MIN = 60_000;
export const SCHEDULE_DAY = 1440 * SCHEDULE_MIN;
export const SHANGHAI_OFFSET_MS = 480 * SCHEDULE_MIN;

export const DEFAULT_PUBLISH_SCHEDULES: PublishSchedules = {
  daemon: { mode: "interval", minutes: 60 },
};

const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const INVALID_RULE_MSG =
  "请输入 1–1440 的整数分钟，或不重复的 24 小时时刻（HH:MM）";

export class InvalidScheduleError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "InvalidScheduleError";
  }
}

export class ScheduleConflictError extends Error {
  readonly statusCode = 409;
  constructor(message = "调度时间已变化，请取消后重新修改") {
    super(message);
    this.name = "ScheduleConflictError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function exactKeys(obj: Record<string, unknown>, expected: string[]): boolean {
  const keys = Object.keys(obj);
  return (
    keys.length === expected.length &&
    expected.every((key) => Object.prototype.hasOwnProperty.call(obj, key))
  );
}

export function normalizeScheduleRule(raw: unknown): ScheduleRule {
  if (!isPlainObject(raw)) throw new InvalidScheduleError(INVALID_RULE_MSG);
  if (raw.mode === "interval") {
    if (!exactKeys(raw, ["mode", "minutes"]))
      throw new InvalidScheduleError(INVALID_RULE_MSG);
    const minutes = raw.minutes;
    if (
      typeof minutes !== "number" ||
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 1440
    ) {
      throw new InvalidScheduleError(INVALID_RULE_MSG);
    }
    return { mode: "interval", minutes };
  }
  if (raw.mode === "daily") {
    if (!exactKeys(raw, ["mode", "times"]))
      throw new InvalidScheduleError(INVALID_RULE_MSG);
    const times = raw.times;
    if (!Array.isArray(times) || times.length < 1 || times.length > 1440) {
      throw new InvalidScheduleError(INVALID_RULE_MSG);
    }
    const normalized: string[] = [];
    for (const item of times) {
      if (typeof item !== "string" || !TIME_RE.test(item)) {
        throw new InvalidScheduleError(INVALID_RULE_MSG);
      }
      normalized.push(item);
    }
    if (new Set(normalized).size !== normalized.length) {
      throw new InvalidScheduleError(INVALID_RULE_MSG);
    }
    return { mode: "daily", times: [...normalized].sort() };
  }
  throw new InvalidScheduleError(INVALID_RULE_MSG);
}

export function normalizeSchedules(value: unknown): PublishSchedules {
  if (value === undefined) {
    return {
      daemon: { ...DEFAULT_PUBLISH_SCHEDULES.daemon } as ScheduleRule,
    };
  }
  if (!isPlainObject(value) || !exactKeys(value, ["daemon"])) {
    throw new InvalidScheduleError("请设置守护进程检查调度规则");
  }
  return {
    daemon: normalizeScheduleRule(value.daemon),
  };
}

export function safeNormalizeSchedules(value: unknown): PublishSchedules {
  try {
    if (isPlainObject(value) && value.daemon !== undefined) {
      return { daemon: normalizeScheduleRule(value.daemon) };
    }
    return normalizeSchedules(value);
  } catch {
    return normalizeSchedules(undefined);
  }
}

export function timeOffset(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return ((h ?? 0) * 60 + (m ?? 0)) * SCHEDULE_MIN;
}

export function shanghaiMidnight(time: number): number {
  return (
    Math.floor((time + SHANGHAI_OFFSET_MS) / SCHEDULE_DAY) * SCHEDULE_DAY -
    SHANGHAI_OFFSET_MS
  );
}

export function nextSlot(rule: ScheduleRule, after: number): number {
  if (rule.mode === "interval") {
    return after + rule.minutes * SCHEDULE_MIN;
  }
  const midnight = shanghaiMidnight(after);
  for (const t of rule.times) {
    const slot = midnight + timeOffset(t);
    if (slot > after) return slot;
  }
  return midnight + SCHEDULE_DAY + timeOffset(rule.times[0]!);
}

export function latestDailyDay(hour: number, now = Date.now()): string {
  const d = new Date(now + SHANGHAI_OFFSET_MS - hour * 60 * SCHEDULE_MIN);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

export function eveningCheckDue(
  publish: number,
  now: number,
  nextSweep: number,
): boolean {
  const hoursLeft = (publish - now) / (60 * SCHEDULE_MIN);
  if (!(hoursLeft >= 6 && hoursLeft <= 30)) return false;
  const evening = shanghaiMidnight(publish) - 4 * 60 * SCHEDULE_MIN;
  return now >= evening || nextSweep >= publish - 6 * 60 * SCHEDULE_MIN;
}

export function linkCheckDue(
  schedule: number | null,
  created: number,
  previous: number,
  now: number,
): boolean {
  const anchor = schedule || created;
  const eligible = schedule ? schedule + 5 * SCHEDULE_MIN : created;
  return (
    now >= eligible &&
    now < created + 14 * SCHEDULE_DAY &&
    (now < anchor + SCHEDULE_DAY || !(previous >= eligible))
  );
}
