import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { platformSchema } from "@maitian/shared";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const personaParams = z.object({ id: z.string().min(1) });
function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const scheduleBody = z.object({
  enabled: z.boolean().optional(),
  intelTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "时间格式应为 HH:MM")
    .optional(),
  reviewTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "时间格式应为 HH:MM")
    .optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine(isValidTimeZone, "无效的 IANA 时区（例如 Asia/Shanghai）")
    .optional(),
  platforms: z.array(platformSchema).min(1).max(9).optional(),
});

export function registerScheduleRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.get("/api/personas/:id/schedule", async (request) => {
    const { id } = personaParams.parse(request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    return ctx.core.schedules.ensure(id);
  });

  app.put("/api/personas/:id/schedule", async (request) => {
    const { id } = personaParams.parse(request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const parsed = scheduleBody.safeParse(request.body);
    if (!parsed.success)
      throw new HttpError(400, "invalid schedule", parsed.error.issues);
    return ctx.core.schedules.update(id, parsed.data);
  });

  app.post("/api/personas/:id/reviews/run", async (request, reply) => {
    const { id } = personaParams.parse(request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const schedule = ctx.core.schedules.ensure(id);
    const job = ctx.core.jobs.create({
      type: "persona.review_scheduled",
      personaId: id,
      payload: {
        personaId: id,
        day: new Intl.DateTimeFormat("sv-SE", {
          timeZone: schedule.timezone,
        }).format(new Date()),
        timeZone: schedule.timezone,
      },
    });
    return reply.status(202).send({ job });
  });

  app.get("/api/personas/:id/reviews", async (request) => {
    const { id } = personaParams.parse(request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const query = z
      .object({ limit: z.coerce.number().int().positive().max(200).optional() })
      .parse(request.query);
    return { items: ctx.core.reviews.list(id, query.limit) };
  });
}
