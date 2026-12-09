import { formatListenLog, webListenPlan } from "@maitian/publish";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createContext } from "./context.js";

const config = loadConfig();
const ctx = createContext(config);
const app = await createApp(ctx);
ctx.jobRunner.start();
ctx.scheduler.start();
if (!config.demo && process.env.MAITIAN_PUBLISH_DAEMON !== "0")
  ctx.publishDaemon.start();

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`received ${signal}, shutting down`);
  ctx.scheduler.stop();
  ctx.publishDaemon.stop();
  ctx.jobRunner.stop();
  await ctx.publishDaemon.waitForIdle(4000);
  await app.close();
  ctx.db.close();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

const settings = ctx.publishConfig.get();
const requestedHost =
  process.env.HOST !== undefined ? config.host : settings.web?.host || config.host;
const plan = webListenPlan({ host: requestedHost });
await app.listen({ port: config.port, host: plan.host });
console.log(
  formatListenLog(plan, config.port, Boolean(settings.web?.key?.trim())),
);
