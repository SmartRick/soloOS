import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createContext } from "./context.js";

const config = loadConfig();
const ctx = createContext(config);
const app = await createApp(ctx);
ctx.jobRunner.start();
ctx.scheduler.start();
if (process.env.MAITIAN_PUBLISH_DAEMON !== "0")
  ctx.publishDaemon.start();

const shutdown = async (signal: string) => {
  app.log.info(`received ${signal}, shutting down`);
  ctx.scheduler.stop();
  ctx.publishDaemon.stop();
  ctx.jobRunner.stop();
  await app.close();
  ctx.db.close();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.port, host: config.host });
app.log.info(`Maitian API ready: http://${config.host}:${config.port}`);
