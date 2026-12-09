import { useEffect, useMemo, useRef, useState } from "react";
import {
  BrainIcon,
  CaretDownIcon,
  CheckIcon,
  EyeIcon,
  SlidersHorizontalIcon,
} from "@phosphor-icons/react";
import openaiIcon from "../assets/providers/openai.svg";
import anthropicIcon from "../assets/providers/anthropic.svg";
import googleIcon from "../assets/providers/google.svg";
import deepseekIcon from "../assets/providers/deepseek.svg";
import dashscopeIcon from "../assets/providers/dashscope.svg";
import zhipuIcon from "../assets/providers/zhipu.svg";
import moonshotIcon from "../assets/providers/moonshot.svg";
import minimaxIcon from "../assets/providers/minimax.svg";
import volcesIcon from "../assets/providers/volces.svg";
import siliconflowIcon from "../assets/providers/siliconflow.ico";
import openrouterIcon from "../assets/providers/openrouter.svg";
import xaiIcon from "../assets/providers/xai.svg";
import groqIcon from "../assets/providers/groq.ico";
import mistralIcon from "../assets/providers/mistral.svg";
import ollamaIcon from "../assets/providers/ollama.svg";
import lmstudioIcon from "../assets/providers/lmstudio.ico";

export type AiApiFormatValue =
  | "auto"
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai"
  | "mistral-conversations"
  | "azure-openai-responses";

export const AI_API_FORMAT_OPTIONS: Array<{
  value: AiApiFormatValue;
  label: string;
  hint: string;
}> = [
  {
    value: "openai-completions",
    label: "OpenAI Chat Completions",
    hint: "/v1/chat/completions（最通用，绝大多数国产与中转站支持）",
  },
  {
    value: "openai-responses",
    label: "OpenAI Responses API",
    hint: "/v1/responses（OpenAI GPT-6 / xAI Grok 最新官方协议）",
  },
  {
    value: "anthropic-messages",
    label: "Anthropic Messages",
    hint: "/v1/messages（Claude 官方与 Anthropic 兼容中转）",
  },
  {
    value: "google-generative-ai",
    label: "Google Gemini Native",
    hint: "generateContent（Gemini 官方原生多模态协议）",
  },
  {
    value: "mistral-conversations",
    label: "Mistral Conversations",
    hint: "Mistral 官方对话协议",
  },
  {
    value: "azure-openai-responses",
    label: "Azure OpenAI Responses",
    hint: "Azure 托管 Responses 协议",
  },
  {
    value: "auto",
    label: "自动匹配（跟随供应商默认）",
    hint: "未填 Base URL 时走官方原生，填写 Base URL 时默认 OpenAI Chat",
  },
];

export interface AiModelPreset {
  id: string;
  label?: string;
  vision?: boolean;
  reasoning?: boolean;
}

export interface AiProviderPreset {
  id: string;
  name: string;
  /** 内部路由用 vendor 标识（自动同步，无需用户手填） */
  providerValue: string;
  /** 该厂商推荐的默认 API 协议格式 */
  defaultApiFormat: AiApiFormatValue;
  /** 自动填充的官方接口地址；留空表示走原生默认地址 */
  baseUrl: string;
  /** 仅用于输入框 placeholder 展示 */
  baseUrlPlaceholder?: string;
  icon?: string;
  local?: boolean;
  native?: boolean;
  note?: string;
  models: AiModelPreset[];
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: "deepseek",
    providerValue: "deepseek",
    defaultApiFormat: "openai-completions",
    name: "DeepSeek 深度求索",
    icon: deepseekIcon,
    baseUrl: "https://api.deepseek.com/v1",
    models: [
      { id: "deepseek-flash", label: "DeepSeek V4.1 Flash（推荐·多模态）", vision: true, reasoning: true },
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro（深度推理）", reasoning: true },
      { id: "deepseek-chat", label: "DeepSeek Chat（兼容别名）" },
      { id: "deepseek-reasoner", label: "DeepSeek Reasoner（兼容别名）", reasoning: true },
    ],
  },
  {
    id: "openai",
    providerValue: "openai",
    defaultApiFormat: "openai-responses",
    name: "OpenAI",
    icon: openaiIcon,
    baseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra（旗舰）", vision: true, reasoning: true },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol（均衡主力）", vision: true, reasoning: true },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra（快速视觉）", vision: true, reasoning: true },
      { id: "gpt-5.6-luna", label: "GPT-5.6 Luna（轻量低价）", vision: true },
      { id: "o3-pro", label: "o3-pro（深度推理）", vision: true, reasoning: true },
    ],
  },
  {
    id: "anthropic",
    providerValue: "anthropic",
    defaultApiFormat: "anthropic-messages",
    name: "Anthropic Claude",
    icon: anthropicIcon,
    baseUrl: "https://api.anthropic.com",
    baseUrlPlaceholder: "https://api.anthropic.com（或填写中转站地址）",
    native: true,
    note: "默认走 Anthropic Messages 协议；若走 OpenAI 兼容中转站，切换右侧协议并填写中转 Base URL。",
    models: [
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5（推荐）", vision: true, reasoning: true },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5（旗舰）", vision: true, reasoning: true },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2（复杂推理）", vision: true, reasoning: true },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5（高速轻量）", vision: true },
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6（稳定版）", vision: true, reasoning: true },
    ],
  },
  {
    id: "google",
    providerValue: "google",
    defaultApiFormat: "google-generative-ai",
    name: "Google Gemini",
    icon: googleIcon,
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    baseUrlPlaceholder: "https://generativelanguage.googleapis.com/v1beta",
    native: true,
    note: "默认走 Gemini 官方原生协议；如经 OpenAI 兼容网关转发，切换协议格式即可。",
    models: [
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon（旗舰）", vision: true, reasoning: true },
      { id: "gemini-4-neon", label: "Gemini 4 Neon（高速长文）", vision: true, reasoning: true },
      { id: "gemini-4-argon", label: "Gemini 4 Argon（性价比）", vision: true, reasoning: true },
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen（轻量）", vision: true },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash（高吞吐）", vision: true, reasoning: true },
      { id: "gemini-flash-latest", label: "Gemini Flash Latest（滚动别名）", vision: true, reasoning: true },
    ],
  },
  {
    id: "dashscope",
    providerValue: "dashscope",
    defaultApiFormat: "openai-completions",
    name: "阿里云百炼（通义）",
    icon: dashscopeIcon,
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: [
      { id: "qwen3.8-max", label: "Qwen 3.8 Max（旗舰）", vision: true, reasoning: true },
      { id: "qwen3.8-flash", label: "Qwen 3.8 Flash（快速）", vision: true, reasoning: true },
      { id: "qwen3.8-omni-flash", label: "Qwen 3.8 Omni Flash（全模态）", vision: true, reasoning: true },
      { id: "qwen3.8-27b", label: "Qwen 3.8 27B", vision: true, reasoning: true },
      { id: "qwen-vl-max", label: "Qwen VL Max（视觉）", vision: true },
    ],
  },
  {
    id: "zhipu",
    providerValue: "zhipu",
    defaultApiFormat: "openai-completions",
    name: "智谱 GLM",
    icon: zhipuIcon,
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: [
      { id: "glm-5.4", label: "GLM-5.4（最新旗舰·多模态）", vision: true, reasoning: true },
      { id: "glm-5.3", label: "GLM-5.3（长程推理）", reasoning: true },
      { id: "glm-5.3-flash", label: "GLM-5.3 Flash（高速多模态）", vision: true, reasoning: true },
      { id: "glm-5.3-highspeed", label: "GLM-5.3 Highspeed", reasoning: true },
      { id: "glm-5.2", label: "GLM-5.2", reasoning: true },
      { id: "glm-4.6v", label: "GLM-4.6V（视觉）", vision: true },
    ],
  },
  {
    id: "moonshot",
    providerValue: "moonshot",
    defaultApiFormat: "openai-completions",
    name: "月之暗面 Kimi",
    icon: moonshotIcon,
    baseUrl: "https://api.moonshot.cn/v1",
    models: [
      { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro（旗舰·1M）", vision: true, reasoning: true },
      { id: "kimi-k3.1-pro-highspeed", label: "Kimi K3.1 Pro 高速版", vision: true, reasoning: true },
      { id: "kimi-k3", label: "Kimi K3", vision: true, reasoning: true },
      { id: "kimi-k2-thinking", label: "Kimi K2 Thinking", reasoning: true },
    ],
  },
  {
    id: "minimax",
    providerValue: "minimax",
    defaultApiFormat: "openai-completions",
    name: "MiniMax",
    icon: minimaxIcon,
    baseUrl: "https://api.minimax.chat/v1",
    models: [
      { id: "MiniMax-M4", label: "MiniMax M4（旗舰·1M）", vision: true, reasoning: true },
      { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash（多模态）", vision: true, reasoning: true },
      { id: "MiniMax-M3", label: "MiniMax M3", vision: true },
    ],
  },
  {
    id: "volces",
    providerValue: "volces",
    defaultApiFormat: "openai-completions",
    name: "字节火山方舟（豆包）",
    icon: volcesIcon,
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    note: "可直接选模型 ID，或手动输入你在火山方舟创建的接入点 ID（ep-...）。",
    models: [
      { id: "doubao-seed-2.1-pro", label: "Doubao Seed 2.1 Pro（旗舰）", vision: true, reasoning: true },
      { id: "doubao-seed-2.1-lite", label: "Doubao Seed 2.1 Lite（均衡）", vision: true, reasoning: true },
      { id: "doubao-seed-2.1-turbo", label: "Doubao Seed 2.1 Turbo（高速）", vision: true },
      { id: "doubao-seed-2.1-pro-260915", label: "Doubao Seed 2.1 Pro (260915)", vision: true, reasoning: true },
    ],
  },
  {
    id: "siliconflow",
    providerValue: "siliconflow",
    defaultApiFormat: "openai-completions",
    name: "硅基流动 SiliconFlow",
    icon: siliconflowIcon,
    baseUrl: "https://api.siliconflow.cn/v1",
    models: [
      { id: "deepseek-ai/DeepSeek-V4-Pro", label: "DeepSeek V4 Pro", reasoning: true },
      { id: "deepseek-ai/DeepSeek-V4.1-Flash", label: "DeepSeek V4.1 Flash", vision: true, reasoning: true },
      { id: "zai-org/GLM-5.4", label: "GLM-5.4", vision: true, reasoning: true },
      { id: "Qwen/Qwen3.8-27B", label: "Qwen 3.8 27B", vision: true, reasoning: true },
    ],
  },
  {
    id: "openrouter",
    providerValue: "openrouter",
    defaultApiFormat: "openai-completions",
    name: "OpenRouter",
    icon: openrouterIcon,
    baseUrl: "https://openrouter.ai/api/v1",
    note: "模型名带供应商前缀，如 openai/gpt-6.2-sol、anthropic/claude-sonnet-5-5。",
    models: [
      { id: "openai/gpt-6.2-astra", label: "OpenAI GPT-6.2 Astra", vision: true, reasoning: true },
      { id: "anthropic/claude-sonnet-5-5", label: "Claude Sonnet 5.5", vision: true, reasoning: true },
      { id: "google/gemini-4-argon", label: "Gemini 4 Argon", vision: true, reasoning: true },
      { id: "deepseek/deepseek-v4-pro", label: "DeepSeek V4 Pro", reasoning: true },
      { id: "z-ai/glm-5.4", label: "智谱 GLM-5.4", vision: true, reasoning: true },
      { id: "z-ai/glm-5.3-flash", label: "智谱 GLM-5.3 Flash", vision: true, reasoning: true },
    ],
  },
  {
    id: "xai",
    providerValue: "xai",
    defaultApiFormat: "openai-responses",
    name: "xAI Grok",
    icon: xaiIcon,
    baseUrl: "https://api.x.ai/v1",
    models: [
      { id: "grok-4.7", label: "Grok 4.7（最新旗舰）", vision: true, reasoning: true },
      { id: "grok-4.6", label: "Grok 4.6", vision: true, reasoning: true },
      { id: "grok-4.5", label: "Grok 4.5", vision: true, reasoning: true },
      { id: "grok-4.20-reasoning", label: "Grok 4.20 Reasoning", vision: true, reasoning: true },
    ],
  },
  {
    id: "groq",
    providerValue: "groq",
    defaultApiFormat: "openai-completions",
    name: "Groq",
    icon: groqIcon,
    baseUrl: "https://api.groq.com/openai/v1",
    models: [
      { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B（多模态）", vision: true, reasoning: true },
      { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B", reasoning: true },
      { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B", reasoning: true },
    ],
  },
  {
    id: "mistral",
    providerValue: "mistral",
    defaultApiFormat: "mistral-conversations",
    name: "Mistral",
    icon: mistralIcon,
    baseUrl: "https://api.mistral.ai",
    models: [
      { id: "mistral-large-latest", label: "Mistral Large Latest（旗舰）", vision: true, reasoning: true },
      { id: "mistral-medium-latest", label: "Mistral Medium Latest（均衡）", vision: true },
      { id: "mistral-small-latest", label: "Mistral Small Latest（高速）", vision: true, reasoning: true },
      { id: "codestral-latest", label: "Codestral Latest（代码）" },
    ],
  },
  {
    id: "ollama",
    providerValue: "ollama",
    defaultApiFormat: "openai-completions",
    name: "Ollama（本地）",
    icon: ollamaIcon,
    baseUrl: "http://127.0.0.1:11434/v1",
    local: true,
    note: "本地推理服务，一般无需填写 API Key。",
    models: [
      { id: "qwen3.8", label: "Qwen 3.8", vision: true, reasoning: true },
      { id: "glm-5.2", label: "GLM-5.2", reasoning: true },
      { id: "deepseek-v4", label: "DeepSeek V4", reasoning: true },
      { id: "gemma4", label: "Gemma 4", vision: true },
      { id: "gpt-oss:20b", label: "GPT-OSS 20B", reasoning: true },
    ],
  },
  {
    id: "lmstudio",
    providerValue: "lmstudio",
    defaultApiFormat: "openai-completions",
    name: "LM Studio（本地）",
    icon: lmstudioIcon,
    baseUrl: "http://127.0.0.1:1234/v1",
    local: true,
    note: "本地推理服务，模型名填 LM Studio 已加载的模型标识。",
    models: [{ id: "local-model", label: "当前已加载模型" }],
  },
  {
    id: "custom",
    providerValue: "custom",
    defaultApiFormat: "openai-completions",
    name: "自定义 / 中转站",
    baseUrl: "",
    baseUrlPlaceholder: "https://your-proxy.example.com/v1",
    note: "支持任意 OpenAI Chat、Responses、Anthropic 或 Gemini 兼容中转站；请在下方填入 Base URL 并选择对应协议。",
    models: [],
  },
];

export function matchProviderPreset(
  provider: string,
  baseUrl?: string,
): AiProviderPreset | undefined {
  const norm = provider.trim().toLowerCase();
  const byId = AI_PROVIDER_PRESETS.find(
    (p) => p.id === norm || p.providerValue === norm,
  );
  if (byId) return byId;
  const url = (baseUrl || "").trim().toLowerCase();
  if (url) {
    const byUrl = AI_PROVIDER_PRESETS.find(
      (p) => p.baseUrl && url.startsWith(p.baseUrl.toLowerCase().replace(/\/v\d.*$/, "")),
    );
    if (byUrl) return byUrl;
  }
  return undefined;
}

export function AiProviderPicker({
  provider,
  model,
  baseUrl,
  disabled = false,
  onSelectPreset,
}: {
  provider: string;
  model: string;
  baseUrl: string;
  disabled?: boolean;
  onSelectPreset: (patch: {
    provider: string;
    model: string;
    baseUrl: string;
    apiFormat: AiApiFormatValue;
    openAdvanced?: boolean;
  }) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = matchProviderPreset(provider, baseUrl);

  useEffect(() => {
    if (!open) return;
    const handler = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, [open]);

  const choose = (preset: AiProviderPreset) => {
    setOpen(false);
    if (preset.id === "custom") {
      onSelectPreset({
        provider: "custom",
        model: model || "",
        baseUrl: baseUrl || "",
        apiFormat: "openai-completions",
        openAdvanced: true,
      });
      return;
    }
    const keepCurrent = preset.models.some((m) => m.id === model);
    onSelectPreset({
      provider: preset.providerValue,
      model: keepCurrent ? model : (preset.models[0]?.id ?? model),
      baseUrl: preset.baseUrl,
      apiFormat: preset.defaultApiFormat,
    });
  };

  return (
    <div className="ops-field" ref={rootRef} style={{ position: "relative" }}>
      <span className="ops-field-label">模型供应商</span>
      <button
        type="button"
        className="aip-trigger"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="aip-trigger-left">
          {current?.icon ? (
            <img src={current.icon} alt="" className="aip-logo" />
          ) : (
            <span className="aip-logo-fallback">
              <SlidersHorizontalIcon size={14} />
            </span>
          )}
          <strong>{current?.name || provider || "请选择供应商"}</strong>
          {current?.local ? (
            <span className="sys-cap-tag">本地免 Key</span>
          ) : current?.native ? (
            <span className="sys-cap-tag is-accent">官方原生</span>
          ) : null}
        </span>
        <CaretDownIcon size={14} className={open ? "aip-caret is-open" : "aip-caret"} />
      </button>

      {open ? (
        <div className="aip-menu" role="listbox" aria-label="选择 AI 供应商">
          {AI_PROVIDER_PRESETS.map((preset) => {
            const active = current?.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                role="option"
                aria-selected={active}
                className={`aip-option${active ? " is-active" : ""}`}
                onClick={() => choose(preset)}
              >
                {preset.icon ? (
                  <img src={preset.icon} alt="" className="aip-logo" />
                ) : (
                  <span className="aip-logo-fallback">
                    <SlidersHorizontalIcon size={13} />
                  </span>
                )}
                <span className="aip-option-text">
                  <b>{preset.name}</b>
                  {preset.local ? <small>本地</small> : null}
                </span>
                {active ? <CheckIcon size={13} weight="bold" className="aip-check" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Editable dropdown combobox for AI model selection:
 * users can either type any arbitrary model ID or choose from the provider's latest models.
 */
export function AiModelCombobox({
  value,
  models,
  disabled = false,
  placeholder = "输入模型 ID 或点右侧下拉选择",
  onChange,
}: {
  value: string;
  models: AiModelPreset[];
  disabled?: boolean;
  placeholder?: string;
  onChange: (nextModel: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
        setFiltering(false);
      }
    };
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, [open]);

  const displayed = useMemo(() => {
    if (!filtering) return models;
    const q = value.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.label ?? "").toLowerCase().includes(q),
    );
  }, [models, value, filtering]);

  const hasExactMatch = models.some((m) => m.id === value.trim());

  return (
    <div className="aip-combo" ref={wrapRef}>
      <div className="aip-combo-input-wrap">
        <input
          className="ops-form-input aip-combo-input"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onFocus={() => {
            if (models.length) {
              setFiltering(false);
              setOpen(true);
            }
          }}
          onChange={(e) => {
            onChange(e.target.value);
            if (models.length) {
              setFiltering(true);
              setOpen(true);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              setFiltering(false);
            } else if (e.key === "ArrowDown" && models.length) {
              setOpen(true);
            }
          }}
        />
        {models.length ? (
          <button
            type="button"
            className="aip-combo-toggle"
            aria-label="展开模型列表"
            tabIndex={-1}
            disabled={disabled}
            onClick={() => {
              setFiltering(false);
              setOpen((v) => !v);
            }}
          >
            <CaretDownIcon size={14} className={open ? "aip-caret is-open" : "aip-caret"} />
          </button>
        ) : null}
      </div>

      {open && models.length ? (
        <div className="aip-combo-menu" role="listbox" aria-label="推荐模型列表">
          {displayed.map((item) => {
            const active = value.trim() === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                className={`aip-combo-option${active ? " is-active" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(item.id);
                  setOpen(false);
                  setFiltering(false);
                }}
              >
                <div className="aip-combo-option-main">
                  <strong>{item.id}</strong>
                  {item.label && item.label !== item.id ? (
                    <small>{item.label}</small>
                  ) : null}
                </div>
                <div className="aip-combo-option-tags">
                  {item.reasoning ? (
                    <span className="aip-cap" title="支持思考过程">
                      <BrainIcon size={11} weight="duotone" /> 思考
                    </span>
                  ) : null}
                  {item.vision ? (
                    <span className="aip-cap is-vision" title="支持视觉识图">
                      <EyeIcon size={11} weight="duotone" /> 视觉
                    </span>
                  ) : null}
                  {active ? <CheckIcon size={13} weight="bold" className="aip-check" /> : null}
                </div>
              </button>
            );
          })}
          {value.trim() && !hasExactMatch ? (
            <button
              type="button"
              className="aip-combo-option is-custom"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(value.trim());
                setOpen(false);
                setFiltering(false);
              }}
            >
              <div className="aip-combo-option-main">
                <strong>使用自定义 ID：{value.trim()}</strong>
                <small>保留当前手动输入的模型标识</small>
              </div>
            </button>
          ) : null}
          {!displayed.length && !value.trim() ? (
            <div className="aip-combo-empty">可直接输入任意模型 ID</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface AiApiFormatPickerProps {
  value: AiApiFormatValue;
  disabled?: boolean;
  onChange: (value: AiApiFormatValue) => void;
}

export function AiApiFormatPicker({
  value,
  disabled,
  onChange,
}: AiApiFormatPickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current =
    AI_API_FORMAT_OPTIONS.find((o) => o.value === value) ??
    AI_API_FORMAT_OPTIONS[0]!;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="ops-field" ref={rootRef}>
      <span className="ops-field-label">API 协议格式</span>
      <div style={{ position: "relative" }}>
        <button
          type="button"
          className="aip-trigger"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="API 协议格式"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="aip-trigger-left">
            <strong style={{ fontWeight: 500 }}>{current.label}</strong>
          </span>
          <CaretDownIcon
            size={14}
            className={open ? "aip-caret is-open" : "aip-caret"}
          />
        </button>
        {open ? (
          <div className="aip-combo-menu" role="listbox" aria-label="选择 API 协议格式">
            {AI_API_FORMAT_OPTIONS.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`aip-combo-option${active ? " is-active" : ""}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <div className="aip-combo-option-main">
                    <strong>{opt.label}</strong>
                    <small>{opt.hint}</small>
                  </div>
                  {active ? (
                    <CheckIcon size={13} weight="bold" className="aip-check" />
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <span className="ops-field-hint">{current.hint}</span>
    </div>
  );
}
