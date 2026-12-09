import type { DB } from "@maitian/db";
import type { DataXClient } from "@maitian/datax";
import type { AgentService } from "@maitian/agent";
import type { AppConfig } from "./config.js";

const META_KEY = "runtime.config.v1";

export interface RuntimeConfigOverrides {
  datax?: {
    apiKey?: string;
    baseUrl?: string;
    dailyBudgetUsd?: number;
    minIntervalMs?: number;
    timeoutMs?: number;
  };
  agent?: {
    provider?: string;
    model?: string;
    apiKey?: string;
    baseUrl?: string;
    apiFormat?: string;
  };
  mcp?: {
    token?: string;
  };
}

export interface RuntimeConfigPatch {
  datax?: {
    apiKey?: string | null;
    baseUrl?: string | null;
    dailyBudgetUsd?: number | null;
    minIntervalMs?: number | null;
    timeoutMs?: number | null;
  };
  agent?: {
    provider?: string | null;
    model?: string | null;
    apiKey?: string | null;
    baseUrl?: string | null;
    apiFormat?: string | null;
  };
  mcp?: {
    token?: string | null;
  };
}

export interface RuntimeConfigView {
  demo: boolean;
  datax: {
    apiKeyConfigured: boolean;
    apiKeyMasked: string;
    apiKeySource: "override" | "env" | "none";
    baseUrl: string;
    dailyBudgetUsd: number;
    minIntervalMs: number;
    timeoutMs: number;
  };
  agent: {
    configured: boolean;
    provider: string;
    model: string;
    baseUrl: string;
    apiFormat: string;
    apiKeyConfigured: boolean;
    apiKeyMasked: string;
    apiKeySource: "override" | "env" | "none";
  };
  mcp: {
    url: string;
    tokenRequired: boolean;
    tokenMasked: string;
    tokenSource: "override" | "env" | "none";
  };
  attachments: {
    maxTotalMb: number;
    maxConversationMb: number;
    maxFileMb: number;
  };
}

function maskSecret(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (value.length <= 8) return "••••••••";
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

function readOverrides(db: DB): RuntimeConfigOverrides {
  try {
    const row = db
      .prepare("SELECT value FROM meta WHERE key=?")
      .get(META_KEY) as { value?: string } | undefined;
    if (!row?.value) return {};
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as RuntimeConfigOverrides)
      : {};
  } catch {
    return {};
  }
}

function writeOverrides(db: DB, overrides: RuntimeConfigOverrides): void {
  db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(META_KEY, JSON.stringify(overrides));
}

export class RuntimeConfigService {
  private readonly envBase: {
    datax: AppConfig["datax"];
    agent: AppConfig["agent"];
    mcp: AppConfig["mcp"];
  };
  private overrides: RuntimeConfigOverrides;

  constructor(
    private readonly db: DB,
    private readonly config: AppConfig,
    private readonly datax: DataXClient,
    private readonly agent: AgentService,
  ) {
    this.envBase = {
      datax: { ...config.datax },
      agent: { ...config.agent },
      mcp: { ...config.mcp },
    };
    this.overrides = config.demo ? {} : readOverrides(db);
    if (!config.demo) this.apply();
  }

  private apply(): void {
    const dx = this.overrides.datax ?? {};
    const ag = this.overrides.agent ?? {};
    const mc = this.overrides.mcp ?? {};

    const dataxApiKey =
      dx.apiKey !== undefined ? dx.apiKey : this.envBase.datax.apiKey;
    const dataxBaseUrl =
      dx.baseUrl !== undefined && dx.baseUrl
        ? dx.baseUrl
        : this.envBase.datax.baseUrl;
    const dailyBudgetUsd =
      dx.dailyBudgetUsd !== undefined
        ? dx.dailyBudgetUsd
        : this.envBase.datax.dailyBudgetUsd;
    const minIntervalMs =
      dx.minIntervalMs !== undefined
        ? dx.minIntervalMs
        : this.envBase.datax.minIntervalMs;
    const timeoutMs =
      dx.timeoutMs !== undefined
        ? dx.timeoutMs
        : this.envBase.datax.timeoutMs;

    this.config.datax = {
      apiKey: dataxApiKey,
      baseUrl: dataxBaseUrl,
      dailyBudgetUsd,
      minIntervalMs,
      timeoutMs,
    };
    this.datax.reconfigure(this.config.datax);

    const provider =
      ag.provider !== undefined && ag.provider
        ? ag.provider
        : this.envBase.agent.provider;
    const model =
      ag.model !== undefined && ag.model
        ? ag.model
        : this.envBase.agent.model;
    const agentApiKey =
      ag.apiKey !== undefined ? ag.apiKey : this.envBase.agent.apiKey;
    const agentBaseUrl =
      ag.baseUrl !== undefined ? ag.baseUrl : this.envBase.agent.baseUrl;
    const agentApiFormat =
      ag.apiFormat !== undefined && ag.apiFormat
        ? ag.apiFormat
        : (this.envBase.agent.apiFormat || "auto");

    this.config.agent = {
      provider,
      model,
      apiKey: agentApiKey,
      baseUrl: agentBaseUrl,
      apiFormat: agentApiFormat,
    };
    this.agent.reconfigure({
      ...this.config.agent,
      allowEnvFallback: !this.config.demo,
    });

    const mcpToken =
      mc.token !== undefined ? mc.token : this.envBase.mcp.token;
    this.config.mcp = { token: mcpToken };
  }

  getView(): RuntimeConfigView {
    const dx = this.overrides.datax ?? {};
    const ag = this.overrides.agent ?? {};
    const mc = this.overrides.mcp ?? {};
    const effectiveDxKey = this.config.demo ? "" : this.config.datax.apiKey;
    const effectiveAgKey = this.config.demo ? "" : this.config.agent.apiKey;
    const effectiveMcp = this.config.demo ? "" : this.config.mcp.token;

    const dxSource: "override" | "env" | "none" = this.config.demo
      ? "none"
      : dx.apiKey
        ? "override"
        : dx.apiKey === ""
          ? "none"
          : this.envBase.datax.apiKey
            ? "env"
            : "none";
    const agSource: "override" | "env" | "none" = this.config.demo
      ? "none"
      : ag.apiKey
        ? "override"
        : ag.apiKey === ""
          ? "none"
          : this.envBase.agent.apiKey
            ? "env"
            : "none";
    const mcpSource: "override" | "env" | "none" = this.config.demo
      ? "none"
      : mc.token
        ? "override"
        : mc.token === ""
          ? "none"
          : this.envBase.mcp.token
            ? "env"
            : "none";

    return {
      demo: this.config.demo,
      datax: {
        apiKeyConfigured: Boolean(effectiveDxKey),
        apiKeyMasked: maskSecret(effectiveDxKey),
        apiKeySource: dxSource,
        baseUrl: this.config.datax.baseUrl,
        dailyBudgetUsd: this.config.datax.dailyBudgetUsd,
        minIntervalMs: this.config.datax.minIntervalMs,
        timeoutMs: this.config.datax.timeoutMs,
      },
      agent: {
        configured: this.config.demo || this.agent.configured,
        provider: this.config.agent.provider,
        model: this.config.agent.model,
        baseUrl: this.config.agent.baseUrl ?? "",
        apiFormat: this.config.agent.apiFormat || "auto",
        apiKeyConfigured: Boolean(effectiveAgKey),
        apiKeyMasked: maskSecret(effectiveAgKey),
        apiKeySource: agSource,
      },
      mcp: {
        url: "/mcp",
        tokenRequired: Boolean(effectiveMcp),
        tokenMasked: maskSecret(effectiveMcp),
        tokenSource: mcpSource,
      },
      attachments: {
        maxTotalMb: Math.round(this.config.attachments.maxTotalBytes / 1024 / 1024),
        maxConversationMb: Math.round(
          this.config.attachments.maxConversationBytes / 1024 / 1024,
        ),
        maxFileMb: Math.round(this.config.attachments.maxFileBytes / 1024 / 1024),
      },
    };
  }

  update(patch: RuntimeConfigPatch): RuntimeConfigView {
    const next: RuntimeConfigOverrides = {
      datax: { ...(this.overrides.datax ?? {}) },
      agent: { ...(this.overrides.agent ?? {}) },
      mcp: { ...(this.overrides.mcp ?? {}) },
    };

    if (patch.datax) {
      if (patch.datax.apiKey === null || patch.datax.apiKey === "") {
        next.datax!.apiKey = "";
      } else if (typeof patch.datax.apiKey === "string") {
        next.datax!.apiKey = patch.datax.apiKey.trim();
      }
      if (patch.datax.baseUrl === null || patch.datax.baseUrl === "") {
        delete next.datax!.baseUrl;
      } else if (typeof patch.datax.baseUrl === "string") {
        next.datax!.baseUrl = patch.datax.baseUrl.trim();
      }
      if (patch.datax.dailyBudgetUsd === null) {
        delete next.datax!.dailyBudgetUsd;
      } else if (typeof patch.datax.dailyBudgetUsd === "number") {
        next.datax!.dailyBudgetUsd = patch.datax.dailyBudgetUsd;
      }
      if (patch.datax.minIntervalMs === null) {
        delete next.datax!.minIntervalMs;
      } else if (typeof patch.datax.minIntervalMs === "number") {
        next.datax!.minIntervalMs = patch.datax.minIntervalMs;
      }
      if (patch.datax.timeoutMs === null) {
        delete next.datax!.timeoutMs;
      } else if (typeof patch.datax.timeoutMs === "number") {
        next.datax!.timeoutMs = patch.datax.timeoutMs;
      }
    }

    if (patch.agent) {
      if (patch.agent.provider === null || patch.agent.provider === "") {
        delete next.agent!.provider;
      } else if (typeof patch.agent.provider === "string") {
        next.agent!.provider = patch.agent.provider.trim();
      }
      if (patch.agent.model === null || patch.agent.model === "") {
        delete next.agent!.model;
      } else if (typeof patch.agent.model === "string") {
        next.agent!.model = patch.agent.model.trim();
      }
      if (patch.agent.apiKey === null || patch.agent.apiKey === "") {
        next.agent!.apiKey = "";
      } else if (typeof patch.agent.apiKey === "string") {
        next.agent!.apiKey = patch.agent.apiKey.trim();
      }
      if (patch.agent.baseUrl === null || patch.agent.baseUrl === "") {
        next.agent!.baseUrl = "";
      } else if (typeof patch.agent.baseUrl === "string") {
        next.agent!.baseUrl = patch.agent.baseUrl.trim();
      }
      if (patch.agent.apiFormat === null || patch.agent.apiFormat === "") {
        delete next.agent!.apiFormat;
      } else if (typeof patch.agent.apiFormat === "string") {
        next.agent!.apiFormat = patch.agent.apiFormat.trim();
      }
    }

    if (patch.mcp) {
      if (patch.mcp.token === null || patch.mcp.token === "") {
        next.mcp!.token = "";
      } else if (typeof patch.mcp.token === "string") {
        next.mcp!.token = patch.mcp.token.trim();
      }
    }

    this.overrides = next;
    writeOverrides(this.db, next);
    this.apply();
    return this.getView();
  }
}
