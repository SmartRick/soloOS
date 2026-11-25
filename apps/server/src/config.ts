import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config();

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "../../..");

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  webOrigins: string[];
  datax: {
    apiKey: string;
    baseUrl: string;
    dailyBudgetUsd: number;
    minIntervalMs: number;
    timeoutMs: number;
  };
  agent: {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl: string;
  };
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(REPO_ROOT, process.env.MAITIAN_DATA_DIR ?? "data");
  return {
    port: envNumber("PORT", 8790),
    host: process.env.HOST ?? "127.0.0.1",
    dataDir,
    dbPath: process.env.MAITIAN_DB ?? path.join(dataDir, "maitian.db"),
    webOrigins: (process.env.WEB_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    datax: {
      apiKey: process.env.DATAXAPI_API_KEY ?? "",
      baseUrl: process.env.DATAXAPI_BASE_URL ?? "https://api.dataxapi.com",
      dailyBudgetUsd: envNumber("DATAXAPI_DAILY_BUDGET_USD", 2),
      minIntervalMs: envNumber("DATAXAPI_MIN_INTERVAL_MS", 250),
      timeoutMs: envNumber("DATAXAPI_TIMEOUT_MS", 120_000),
    },
    agent: {
      provider: process.env.AGENT_PROVIDER ?? "deepseek",
      model: process.env.AGENT_MODEL ?? "deepseek-chat",
      apiKey: process.env.AGENT_API_KEY ?? "",
      baseUrl: process.env.AGENT_BASE_URL ?? "",
    },
  };
}
