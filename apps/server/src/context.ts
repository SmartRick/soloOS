import { DataXArchiveRepository, openDatabase, type DB } from "@maitian/db";
import { DataXClient, MediaArchive } from "@maitian/datax";
import { createCoreServices, type CoreServices } from "@maitian/core";
import { AgentService } from "@maitian/agent";
import type { AppConfig } from "./config.js";
import { seedDemo } from "./demo.js";

export interface AppContext {
  config: AppConfig;
  db: DB;
  datax: DataXClient;
  media: MediaArchive;
  core: CoreServices;
  agent: AgentService;
}

export function createContext(config: AppConfig): AppContext {
  const db = openDatabase(config.dbPath);
  if (config.demo) seedDemo(db, config.dataDir);
  const archiveRepo = new DataXArchiveRepository(db);
  const datax = new DataXClient({
    apiKey: config.datax.apiKey,
    baseUrl: config.datax.baseUrl,
    dataDir: config.dataDir,
    archive: archiveRepo,
    dailyBudgetUsd: config.datax.dailyBudgetUsd,
    minIntervalMs: config.datax.minIntervalMs,
    timeoutMs: config.datax.timeoutMs,
    source: "maitian-server",
  });
  const core = createCoreServices(db, datax);
  core.personas.ensureDefault();
  const media = new MediaArchive(config.dataDir, core.repositories.archive);
  const agent = new AgentService(config.agent, core, core.agentRuns);
  return { config, db, datax, media, core, agent };
}
