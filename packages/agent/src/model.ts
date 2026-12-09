import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  createModels,
  createProvider,
  envApiKeyAuth,
  type Model,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { mistralConversationsApi } from "@earendil-works/pi-ai/api/mistral-conversations.lazy";
import { azureOpenAIResponsesApi } from "@earendil-works/pi-ai/api/azure-openai-responses.lazy";

export const AGENT_API_FORMATS = [
  "auto",
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
  "mistral-conversations",
  "azure-openai-responses",
] as const;

export type AgentApiFormat = (typeof AGENT_API_FORMATS)[number];

export interface AgentModelConfig {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  apiFormat?: string;
  allowEnvFallback?: boolean;
}

export class AgentNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentNotConfiguredError";
  }
}

const PROVIDER_KEY_ENV: Record<string, string> = {
  deepseek: "DEEPSEEK_API_KEY",
  "opencode-go": "OPENCODE_GO_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  xai: "XAI_API_KEY",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
  "zai-coding": "ZAI_CODING_API_KEY",
  "zai-coding-cn": "ZAI_CODING_CN_API_KEY",
};

const PROVIDER_DEFAULT_API: Record<string, Exclude<AgentApiFormat, "auto">> = {
  openai: "openai-responses",
  anthropic: "anthropic-messages",
  google: "google-generative-ai",
  xai: "openai-responses",
  mistral: "mistral-conversations",
  deepseek: "openai-completions",
  dashscope: "openai-completions",
  zhipu: "openai-completions",
  moonshot: "openai-completions",
  minimax: "openai-completions",
  volces: "openai-completions",
  siliconflow: "openai-completions",
  openrouter: "openai-completions",
  groq: "openai-completions",
  ollama: "openai-completions",
  lmstudio: "openai-completions",
};

const DEFAULT_BASE_URL_BY_API: Record<Exclude<AgentApiFormat, "auto">, string> = {
  "openai-completions": "https://api.openai.com/v1",
  "openai-responses": "https://api.openai.com/v1",
  "anthropic-messages": "https://api.anthropic.com",
  "google-generative-ai": "https://generativelanguage.googleapis.com/v1beta",
  "mistral-conversations": "https://api.mistral.ai",
  "azure-openai-responses": "https://api.openai.com/v1",
};

const DEFAULT_BASE_URL_BY_PROVIDER: Record<string, string> = {
  deepseek: "https://api.deepseek.com/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  google: "https://generativelanguage.googleapis.com/v1beta",
  dashscope: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  zhipu: "https://open.bigmodel.cn/api/paas/v4",
  moonshot: "https://api.moonshot.cn/v1",
  minimax: "https://api.minimax.chat/v1",
  volces: "https://ark.cn-beijing.volces.com/api/v3",
  siliconflow: "https://api.siliconflow.cn/v1",
  openrouter: "https://openrouter.ai/api/v1",
  xai: "https://api.x.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  mistral: "https://api.mistral.ai",
  ollama: "http://127.0.0.1:11434/v1",
  lmstudio: "http://127.0.0.1:1234/v1",
};

export function normalizeAgentApiFormat(raw?: string | null): AgentApiFormat {
  const value = (raw ?? "").trim().toLowerCase();
  if ((AGENT_API_FORMATS as readonly string[]).includes(value)) {
    return value as AgentApiFormat;
  }
  return "auto";
}

function inferReasoningSupport(modelId: string): boolean {
  return /(reasoner|thinking|\br1\b|qwq|\bo1\b|\bo3\b|\bo4\b|deepseek-(r1|v4|flash)|gemini-(2\.5|3|4)|claude-(sonnet|opus|fable)-[45]|gpt-[56]|qwen3|glm-5|kimi-k[23]|minimax-m|doubao-seed-2|grok-4)/i.test(
    modelId,
  );
}

function createApiDriver(format: Exclude<AgentApiFormat, "auto">) {
  switch (format) {
    case "openai-responses":
      return openAIResponsesApi();
    case "anthropic-messages":
      return anthropicMessagesApi();
    case "google-generative-ai":
      return googleGenerativeAIApi();
    case "mistral-conversations":
      return mistralConversationsApi();
    case "azure-openai-responses":
      return azureOpenAIResponsesApi();
    case "openai-completions":
    default:
      return openAICompletionsApi();
  }
}

function buildCustomResolution(
  format: Exclude<AgentApiFormat, "auto">,
  baseUrl: string,
  modelId: string,
  apiKey: string,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const model: Model<any> = {
    id: modelId,
    name: modelId,
    api: format,
    provider: "maitian-custom",
    baseUrl,
    reasoning: inferReasoningSupport(modelId),
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 32_000,
  };
  const models = createModels();
  if (apiKey) process.env.MAITIAN_AGENT_API_KEY = apiKey;
  const provider = createProvider({
    id: "maitian-custom",
    name: `Maitian custom (${format}) endpoint`,
    baseUrl,
    auth: apiKey
      ? { apiKey: envApiKeyAuth("Maitian agent key", ["MAITIAN_AGENT_API_KEY"]) }
      : { apiKey: { name: "Maitian agent", resolve: async () => ({ auth: {} }) } },
    models: [model],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    api: createApiDriver(format) as any,
  });
  models.setProvider(provider);
  return { models, model };
}

export function resolveAgentModel(config: AgentModelConfig) {
  const providerKey = (config.provider || "").trim().toLowerCase();
  const requestedFormat = normalizeAgentApiFormat(config.apiFormat);
  const baseUrl = (config.baseUrl || "").trim();
  const allowEnv = config.allowEnvFallback !== false;
  const keyEnv = PROVIDER_KEY_ENV[providerKey];
  const resolvedKey =
    config.apiKey || (allowEnv && keyEnv ? (process.env[keyEnv] ?? "") : "");

  // When a custom baseUrl or explicit protocol format is configured, route via that exact protocol.
  if (baseUrl || requestedFormat !== "auto") {
    const effectiveFormat: Exclude<AgentApiFormat, "auto"> =
      requestedFormat !== "auto"
        ? requestedFormat
        : baseUrl
          ? "openai-completions"
          : (PROVIDER_DEFAULT_API[providerKey] ?? "openai-completions");
    const effectiveBaseUrl =
      baseUrl ||
      DEFAULT_BASE_URL_BY_PROVIDER[providerKey] ||
      DEFAULT_BASE_URL_BY_API[effectiveFormat];
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?/i.test(
      effectiveBaseUrl,
    );
    if (!baseUrl && !resolvedKey && !isLocal) {
      throw new AgentNotConfiguredError(
        `未配置 API Key，请在「系统与集成 → AI 与数据集成」填写密钥`,
      );
    }
    return buildCustomResolution(
      effectiveFormat,
      effectiveBaseUrl,
      config.model,
      resolvedKey,
    );
  }

  if (!keyEnv) {
    throw new AgentNotConfiguredError(
      `不支持的 Agent provider: ${config.provider}。可选：${Object.keys(PROVIDER_KEY_ENV).join(", ")}`,
    );
  }
  if (config.apiKey) {
    process.env[keyEnv] = config.apiKey;
  }
  if (!resolvedKey) {
    throw new AgentNotConfiguredError(
      `未配置 ${keyEnv}。请在 .env 中设置 AGENT_API_KEY 或 ${keyEnv}，当前 provider=${config.provider}`,
    );
  }

  const models = builtinModels();
  const model = models.getModel(providerKey, config.model);
  if (model) {
    return { models, model };
  }

  // If the user typed a brand-new model ID not yet in pi-ai's snapshot, keep exact strict
  // error only for unknown built-in lookup when no default URL exists; otherwise route cleanly.
  const fallbackFormat = PROVIDER_DEFAULT_API[providerKey];
  const fallbackBaseUrl = DEFAULT_BASE_URL_BY_PROVIDER[providerKey];
  if (fallbackFormat && fallbackBaseUrl) {
    return buildCustomResolution(
      fallbackFormat,
      fallbackBaseUrl,
      config.model,
      resolvedKey,
    );
  }

  const available = models
    .getModels(providerKey)
    .map((candidate) => candidate.id)
    .join(", ");
  throw new AgentNotConfiguredError(
    `provider ${config.provider} 没有模型 ${config.model}。可用：${available || "（无）"}`,
  );
}
