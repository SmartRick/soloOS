import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "../../..");
dotenv.config({ path: path.join(REPO_ROOT, ".env"), quiet: true });

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

export interface AppConfig {
  demo: boolean;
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
    apiFormat?: string;
  };
  mcp: {
    token: string;
  };
  attachments: {
    maxTotalBytes: number;
    maxConversationBytes: number;
    maxFileBytes: number;
  };
}

export function loadConfig(): AppConfig {
  const demo = process.env.MAITIAN_DEMO === "1" || (process.env.MAITIAN_DEMO === undefined && process.env.MAITIAN_DEV === "1");
  const dataDir = path.resolve(REPO_ROOT, demo ? "demo/intelligence" : process.env.MAITIAN_DATA_DIR ?? "data");
  return {
    demo,
    port: envNumber("PORT", 8790),
    host: process.env.HOST ?? "127.0.0.1",
    dataDir,
    dbPath: demo ? path.join(dataDir, "maitian.db") : process.env.MAITIAN_DB ?? path.join(dataDir, "maitian.db"),
    webOrigins: (process.env.WEB_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    datax: {
      apiKey: demo ? "" : process.env.DATAXAPI_API_KEY ?? "",
      baseUrl: process.env.DATAXAPI_BASE_URL ?? "https://api.dataxapi.com",
      dailyBudgetUsd: envNumber("DATAXAPI_DAILY_BUDGET_USD", 2),
      minIntervalMs: envNumber("DATAXAPI_MIN_INTERVAL_MS", 250),
      timeoutMs: envNumber("DATAXAPI_TIMEOUT_MS", 120_000),
    },
    agent: {
      provider: process.env.AGENT_PROVIDER ?? "deepseek",
      model: process.env.AGENT_MODEL ?? "deepseek-flash",
      apiKey: demo ? "" : process.env.AGENT_API_KEY ?? "",
      baseUrl: process.env.AGENT_BASE_URL ?? "",
      apiFormat: process.env.AGENT_API_FORMAT ?? "auto",
    },
    mcp: {
      token: process.env.MAITIAN_MCP_TOKEN ?? "",
    },
    attachments: {
      maxTotalBytes:
        envNumber("MAITIAN_ATTACHMENT_TOTAL_MB", 512) * 1024 * 1024,
      maxConversationBytes:
        envNumber("MAITIAN_ATTACHMENT_CONVERSATION_MB", 64) * 1024 * 1024,
      maxFileBytes:
        envNumber("MAITIAN_ATTACHMENT_FILE_MB", 8) * 1024 * 1024,
    },
  };
}
