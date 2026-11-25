import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  createModels,
  createProvider,
  envApiKeyAuth,
  type Model,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

export interface AgentModelConfig {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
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
  openrouter: "OPENROUTER_API_KEY",
  "zai-coding": "ZAI_CODING_API_KEY",
  "zai-coding-cn": "ZAI_CODING_CN_API_KEY",
};

export function resolveAgentModel(config: AgentModelConfig) {
  if (config.baseUrl) {
    const model: Model<"openai-completions"> = {
      id: config.model,
      name: config.model,
      api: "openai-completions",
      provider: "maitian-custom",
      baseUrl: config.baseUrl,
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000,
      maxTokens: 32_000,
    };
    const models = createModels();
    if (config.apiKey) process.env.MAITIAN_AGENT_API_KEY = config.apiKey;
    const provider = createProvider({
      id: "maitian-custom",
      name: "Maitian custom OpenAI-compatible endpoint",
      baseUrl: config.baseUrl,
      auth: config.apiKey
        ? { apiKey: envApiKeyAuth("Maitian agent key", ["MAITIAN_AGENT_API_KEY"]) }
        : { apiKey: { name: "Maitian agent", resolve: async () => ({ auth: {} }) } },
      models: [model],
      api: openAICompletionsApi(),
    });
    models.setProvider(provider);
    return { models, model };
  }

  const keyEnv = PROVIDER_KEY_ENV[config.provider];
  if (!keyEnv) {
    throw new AgentNotConfiguredError(
      `不支持的 Agent provider: ${config.provider}。可选：${Object.keys(PROVIDER_KEY_ENV).join(", ")}`,
    );
  }
  if (config.apiKey) {
    process.env[keyEnv] = config.apiKey;
  }
  if (!process.env[keyEnv]) {
    throw new AgentNotConfiguredError(
      `未配置 ${keyEnv}。请在 .env 中设置 AGENT_API_KEY 或 ${keyEnv}，当前 provider=${config.provider}`,
    );
  }

  const models = builtinModels();
  const model =
    models.getModel(config.provider, config.model) ??
    models.getModels(config.provider).find((candidate) => candidate.id === config.model) ??
    models.getModels(config.provider)[0];

  if (!model) {
    throw new AgentNotConfiguredError(
      `provider ${config.provider} 没有可用模型，请检查 AGENT_MODEL=${config.model}`,
    );
  }

  return { models, model };
}
