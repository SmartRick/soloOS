import type { CoreServices } from "@maitian/core";
import type { ScheduleRepository } from "@maitian/db";

function minutesOf(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

function withinWindow(now: string, target: string, windowMinutes = 15): boolean {
  const current = minutesOf(now);
  const start = minutesOf(target);
  return current >= start && current < start + windowMinutes;
}

function localParts(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    minute: `${get("hour")}:${get("minute")}`,
  };
}

export class Scheduler {
  private timer: NodeJS.Timeout | undefined;
  private stopped = true;
  private ticking = false;

  constructor(
    private readonly core: CoreServices,
    private readonly schedules: ScheduleRepository,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.timer = setInterval(() => this.tick(), 30_000);
    this.timer.unref?.();
    this.tick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  tick(): void {
    if (this.stopped || this.ticking) return;
    this.ticking = true;
    try {
      for (const schedule of this.schedules.listEnabled()) {
        try {
          const { day, minute } = localParts(schedule.timezone);
          if (
            schedule.lastIntelDay !== day &&
            withinWindow(minute, schedule.intelTime)
          ) {
            this.core.jobs.create({
              type: "persona.intel_scheduled",
              personaId: schedule.personaId,
              payload: {
                personaId: schedule.personaId,
                platforms: schedule.platforms,
                day,
              },
            });
            this.schedules.markIntel(schedule.personaId, day);
          }
          if (
            schedule.lastReviewDay !== day &&
            withinWindow(minute, schedule.reviewTime)
          ) {
            this.core.jobs.create({
              type: "persona.review_scheduled",
              personaId: schedule.personaId,
              payload: {
                personaId: schedule.personaId,
                day,
                timeZone: schedule.timezone,
              },
            });
            this.schedules.markReview(schedule.personaId, day);
          }
        } catch (error) {
          console.error(
            `画像 ${schedule.personaId} 定时调度出错：`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    } finally {
      this.ticking = false;
    }
  }
}
