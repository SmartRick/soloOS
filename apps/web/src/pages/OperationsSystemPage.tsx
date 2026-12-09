import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import type { OwnAccount } from "@maitian/shared";
import {
  ArrowRightIcon,
  ArrowSquareOutIcon,
  ArrowsClockwiseIcon,
  BellRingingIcon,
  CheckCircleIcon,
  CopyIcon,
  CpuIcon,
  DatabaseIcon,
  FolderOpenIcon,
  InfoIcon,
  ListChecksIcon,
  LockKeyIcon,
  PlusIcon,
  PowerIcon,
  PuzzlePieceIcon,
  SlidersHorizontalIcon,
  SparkleIcon,
  TrashIcon,
  UserCircleIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import {
  api,
  type LegacyPublishSystem,
  type PublishAutostartStatus,
  type RuntimeConfigView,
} from "../api";
import {
  AiApiFormatPicker,
  AiModelCombobox,
  AiProviderPicker,
  matchProviderPreset,
  type AiApiFormatValue,
} from "../components/AiProviderPicker";
import { LegacyLogo } from "../components/LegacyLogo";
import { PathPickerInput } from "../components/PathPickerInput";
import { PlatformLogo } from "../components/PlatformLogo";
import {
  PluginCapabilitiesGrid,
  PluginGuideModal,
} from "../components/PluginGuide";
import {
  AdvancedBrowserModal,
  AdvancedPublishModal,
  AdvancedSecurityModal,
  parseCoreSettings,
  updateOptionalBatches,
  type CoreSettingsForm,
} from "../components/PublishCoreSettingsPanel";
import { AppleSwitch, StatusChip } from "../components/PublishUi";
import { Button, PLATFORM_LABELS } from "../components/ui";
import { Notice } from "../components/WorkspaceUi";
import { fmt, when } from "../components/publish-format";
import { usePersona } from "../state/persona";
import type { Page } from "../navigation";

type SystemTab = "general" | "accounts" | "browser" | "integrations" | "security";

const VALID_TABS = new Set<SystemTab>([
  "general",
  "accounts",
  "browser",
  "integrations",
  "security",
]);

const WORKS_SYNC_PLATFORMS = new Set(["bilibili", "douyin", "xhs"]);
const FOLLOWER_SYNC_PLATFORMS = new Set([
  "bilibili",
  "douyin",
  "xhs",
  "channels",
  "kuaishou",
  "zhihu",
  "youtube",
  "x",
  "instagram",
  "threads",
]);

function summarizeLogin(platforms: LegacyPublishSystem["health"]["platforms"]) {
  const active = platforms.filter((p) => !p.disabled);
  const ok = active.filter((p) => p.state === "ok").length;
  const bad = active.filter((p) => p.state && p.state !== "ok").length;
  if (bad) return { value: `${bad} 家掉线`, note: `${ok}/${active.length} 正常`, warn: true };
  if (!active.length || active.every((p) => !p.state))
    return { value: "待检查", note: `共 ${active.length} 个启用平台`, warn: false };
  return { value: `${ok}/${active.length} 已登录`, note: "登录态正常", warn: false };
}

export function OperationsSystemPage({
  demo = false,
  onNavigate,
}: {
  demo?: boolean;
  onNavigate: (page: Page) => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as SystemTab | null;
  const tab: SystemTab = rawTab && VALID_TABS.has(rawTab) ? rawTab : "general";
  const setTab = (next: SystemTab) => {
    setSearchParams(next === "general" ? {} : { tab: next }, { replace: true });
  };

  const { current: currentPersona } = usePersona();
  const [personaAccounts, setPersonaAccounts] = useState<OwnAccount[]>([]);

  const [data, setData] = useState<LegacyPublishSystem | null>(null);
  const [coreForm, setCoreForm] = useState<CoreSettingsForm | null>(null);
  const [hasWebKey, setHasWebKey] = useState(false);
  const [hasWidgetToken, setHasWidgetToken] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [accounts, setAccounts] = useState<LegacyPublishSystem["bilibiliAccounts"]>([]);
  const [feishuWebhook, setFeishuWebhook] = useState("");
  const [clearFeishu, setClearFeishu] = useState(false);
  const [feishuLogin, setFeishuLogin] = useState(false);
  const [autostart, setAutostart] = useState<PublishAutostartStatus | null>(null);
  const [rtView, setRtView] = useState<RuntimeConfigView | null>(null);
  const [rtForm, setRtForm] = useState({
    agentProvider: "",
    agentModel: "",
    agentBaseUrl: "",
    agentApiFormat: "auto" as AiApiFormatValue,
    agentApiKey: "",
    clearAgentKey: false,
    dataxBaseUrl: "",
    dataxDailyBudget: "",
    dataxMinInterval: "",
    dataxTimeout: "",
    dataxApiKey: "",
    clearDataxKey: false,
    mcpToken: "",
    clearMcpToken: false,
  });

  const [guideOpen, setGuideOpen] = useState(false);
  const [advModal, setAdvModal] = useState<"publish" | "browser" | "security" | null>(null);
  const [agentAdvOpen, setAgentAdvOpen] = useState(false);

  const applyRuntimeView = (rt: RuntimeConfigView) => {
    setRtView(rt);
    setRtForm({
      agentProvider: rt.agent.provider,
      agentModel: rt.agent.model,
      agentBaseUrl: rt.agent.baseUrl,
      agentApiFormat: (rt.agent.apiFormat || "auto") as AiApiFormatValue,
      agentApiKey: "",
      clearAgentKey: false,
      dataxBaseUrl: rt.datax.baseUrl,
      dataxDailyBudget: String(rt.datax.dailyBudgetUsd),
      dataxMinInterval: String(rt.datax.minIntervalMs),
      dataxTimeout: String(rt.datax.timeoutMs),
      dataxApiKey: "",
      clearDataxKey: false,
      mcpToken: "",
      clearMcpToken: false,
    });
  };

  const load = useCallback(async () => {
    setError("");
    // Query Windows/macOS autostart asynchronously so it never blocks opening System Settings.
    void api
      .publishAutostart()
      .then((autoRes) => setAutostart(autoRes))
      .catch(() => undefined);
    try {
      const [sysRes, settingsRes, rtRes] = await Promise.all([
        api.publishLegacySystem(),
        api.publishSettings().catch(() => null),
        api.runtimeConfig().catch(() => null),
      ]);
      setData(sysRes);
      setAccounts(sysRes.bilibiliAccounts);
      setFeishuWebhook("");
      setClearFeishu(false);
      setFeishuLogin(sysRes.integrations.feishu.login);
      if (settingsRes) {
        const raw = settingsRes.settings;
        const web =
          raw.web && typeof raw.web === "object"
            ? (raw.web as Record<string, unknown>)
            : {};
        setHasWebKey(Boolean(typeof web.key === "string" && web.key.trim()));
        setHasWidgetToken(
          Boolean(typeof web.widgetToken === "string" && web.widgetToken.trim()),
        );
        setCoreForm(parseCoreSettings(raw));
      }
      if (rtRes) applyRuntimeView(rtRes);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!currentPersona) {
      setPersonaAccounts([]);
      return;
    }
    let active = true;
    void api
      .accounts(currentPersona.id)
      .then((res) => {
        if (active) setPersonaAccounts(res.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentPersona?.id]);

  const saveSettings = async (patch: Record<string, unknown>, message: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.updatePublishSettings(patch);
      await load();
      setNotice(message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveGeneral = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!coreForm) return;
    const nextBatches = updateOptionalBatches(coreForm.batches, {
      kuaishou: coreForm.optKuaishou,
      zhihu: coreForm.optZhihu,
      wechat: coreForm.optWechat,
    });
    await saveSettings(
      {
        name: coreForm.name.trim() || "麦田",
        rootPath: coreForm.rootPath.trim(),
        batches: nextBatches,
      },
      "常规与工程目录设置已保存（无需重启服务）",
    );
  };

  const saveBrowserBasic = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!coreForm) return;
    await saveSettings(
      {
        plugin: coreForm.plugin,
        pluginDir: coreForm.pluginDir.trim(),
      },
      "发布助手设置已保存",
    );
  };

  const saveSecurityBasic = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!coreForm) return;
    const webPatch: Record<string, unknown> = {};
    if (coreForm.clearWebKey) webPatch.key = "";
    else if (coreForm.webKey.trim()) webPatch.key = coreForm.webKey.trim();
    if (coreForm.clearWidgetToken) webPatch.widgetToken = "";
    else if (coreForm.widgetToken.trim())
      webPatch.widgetToken = coreForm.widgetToken.trim();
    if (!Object.keys(webPatch).length) {
      setNotice("访问口令未发生修改。");
      return;
    }
    await saveSettings({ web: webPatch }, "访问口令设置已更新");
  };

  const togglePlatform = (platformId: string, enable: boolean) => {
    if (!data) return;
    const disabled = new Set(
      data.health.platforms.filter((p) => p.disabled).map((p) => p.id),
    );
    if (enable) disabled.delete(platformId);
    else disabled.add(platformId);
    void saveSettings(
      { disabled: [...disabled] },
      enable ? "已启用该平台" : "已停用该平台",
    );
  };

  const saveAccounts = () => {
    const rows = accounts
      .map((account) => ({
        ...account,
        id:
          account.id.trim() ||
          `bili_${Math.random().toString(36).slice(2, 8)}`,
        name: account.name.trim(),
      }))
      .filter((account) => account.name);
    void saveSettings({ bilibiliAccounts: rows }, "B站多账号配置已保存");
  };

  const saveFeishu = () => {
    const patch: Record<string, unknown> = {
      web: { login: feishuLogin ? "feishu" : "" },
    };
    if (clearFeishu) patch.feishuWebhook = "";
    else if (feishuWebhook.trim()) patch.feishuWebhook = feishuWebhook.trim();
    void saveSettings(
      patch,
      clearFeishu ? "已清除飞书 Webhook" : "飞书通知设置已保存",
    );
  };

  const saveRuntimeConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const budget = Number(rtForm.dataxDailyBudget);
      const interval = Number(rtForm.dataxMinInterval);
      const timeout = Number(rtForm.dataxTimeout);
      const updated = await api.updateRuntimeConfig({
        agent: {
          provider: rtForm.agentProvider.trim() || null,
          model: rtForm.agentModel.trim() || null,
          baseUrl: rtForm.agentBaseUrl.trim(),
          apiFormat: rtForm.agentApiFormat || "auto",
          ...(rtForm.clearAgentKey
            ? { apiKey: null }
            : rtForm.agentApiKey.trim()
              ? { apiKey: rtForm.agentApiKey.trim() }
              : {}),
        },
        datax: {
          baseUrl: rtForm.dataxBaseUrl.trim() || null,
          dailyBudgetUsd: Number.isFinite(budget) && budget >= 0 ? budget : undefined,
          minIntervalMs:
            Number.isInteger(interval) && interval >= 0 ? interval : undefined,
          timeoutMs:
            Number.isInteger(timeout) && timeout >= 1000 ? timeout : undefined,
          ...(rtForm.clearDataxKey
            ? { apiKey: null }
            : rtForm.dataxApiKey.trim()
              ? { apiKey: rtForm.dataxApiKey.trim() }
              : {}),
        },
        mcp: rtForm.clearMcpToken
          ? { token: null }
          : rtForm.mcpToken.trim()
            ? { token: rtForm.mcpToken.trim() }
            : undefined,
      });
      applyRuntimeView(updated);
      setNotice("AI 模型、DataXAPI 与 MCP 运行时配置已热更新生效。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const toggleAutostart = async (enabled: boolean) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await api.setPublishAutostart(enabled);
      setAutostart(next);
      setNotice(
        enabled
          ? next.output || "已启用登录开机自启。"
          : next.output || "已关闭登录开机自启。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const useBuiltinPlugin = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.publishUseBuiltinPlugin();
      await load();
      setNotice(
        `已一键启用内置自研插件${res.builtin.version ? ` v${res.builtin.version}` : ""}（${res.builtin.dir}）。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openPluginStore = async () => {
    setBusy(true);
    setError("");
    try {
      await api.publishOpenPluginStore();
      setNotice("已在专用 Chrome 打开商店页，点击「添加至 Chrome」后回到本页刷新检测即可。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runDoctor = async (platforms?: string[]) => {
    setBusy(true);
    setError("");
    setNotice("正在检查平台登录态…");
    try {
      const result = await api.publishDoctor(platforms);
      await load();
      const entries = Object.entries(result);
      const ok = entries.filter(([, v]) => v.ok).length;
      setNotice(
        entries.length
          ? `登录检查完成：${ok}/${entries.length} 个平台正常。`
          : "没有可检查的平台。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runLogin = async (platforms?: string[]) => {
    setBusy(true);
    setError("");
    try {
      await api.publishLogin(platforms);
      setNotice("已在专用 Chrome 打开创作者后台，请在本机扫码完成登录。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runAccountLogin = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await api.publishAccountLogin(id);
      setNotice(`已打开 B站账号「${res.name}」的独立登录页。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runAccountWorksSync = async () => {
    setBusy(true);
    setError("");
    setNotice("正在采集 B站 / 抖音 / 小红书 历史账号作品（耗时视作品数量而定）…");
    try {
      const rows = await api.publishCollectAccountTraffic();
      await load();
      const ok = rows.filter((r) => !r.error);
      const total = ok.reduce((sum, r) => sum + (r.count ?? 0), 0);
      const matched = ok.reduce((sum, r) => sum + (r.matched ?? 0), 0);
      const matchNote = matched ? `，已自动匹配回填 ${matched} 条发布链接` : "";
      const failed = rows.filter((r) => r.error);
      if (!rows.length) {
        setNotice("没有可采集的已启用账号（需启用 B站、抖音或小红书）。");
      } else if (failed.length) {
        setNotice(
          `同步完成：${ok.length} 个账号共 ${total} 条作品${matchNote}；${failed.map((f) => `${f.id}（${f.error}）`).join("；")}`,
        );
      } else {
        setNotice(
          `同步成功：共采集 ${ok.length} 个账号、${total} 条历史作品${matchNote}。`,
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runMatchAccountLinks = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.publishMatchAccountLinks();
      await load();
      setNotice(
        res.matched
          ? `已从已拉取的账号作品中自动匹配并回填 ${res.matched} 条发布链接。`
          : "未发现可自动匹配的新发布链接（需同平台、标题相近且发布时间临近）。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runFollowers = async () => {
    setBusy(true);
    setError("");
    setNotice("正在采集各平台粉丝数…");
    try {
      await api.publishCollectFollowers();
      await load();
      setNotice("粉丝数采集完成，可前往「流量与粉丝」查看趋势。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runMetrics = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.publishCollectMetrics();
      await load();
      setNotice(
        `已采集 ${res.episodes} 期 ${res.collected} 条数据，总播放 ${fmt(res.total)}。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const runFeishuTest = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.publishTestFeishu(feishuWebhook.trim() || undefined);
      await load();
      setNotice(
        res.ok ? "飞书测试消息发送成功。" : `飞书测试失败：${res.error || "未知错误"}`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <h3>加载系统设置失败</h3>
        <p>{error}</p>
        <Button onClick={() => void load()}>重试</Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <p>正在加载系统与集成…</p>
      </div>
    );
  }

  const { health } = data;
  const plugin = health.plugin;
  const loginStat = summarizeLogin(health.platforms);
  const feishuConfigured = Boolean(data.integrations.feishu.webhook);
  const lastFeishu = data.integrations.feishu.lastTest;
  const anyLoggedIn = health.platforms.some((p) => !p.disabled && p.state === "ok");
  const isMonitorOnly = health.onboarding?.intent === "monitor";
  const setupTotal = isMonitorOnly ? 2 : 3;
  const setupDoneCount =
    (isMonitorOnly ? 0 : health.nas ? 1 : 0) +
    (plugin?.installed ? 1 : 0) +
    (anyLoggedIn ? 1 : 0);
  const showQuickStart = isMonitorOnly
    ? !plugin?.installed
    : !health.nas || !plugin?.installed;
  const activePreset = matchProviderPreset(
    rtForm.agentProvider,
    rtForm.agentBaseUrl,
  );

  const navItems: Array<{
    id: SystemTab;
    label: string;
    hint: string;
    icon: typeof FolderOpenIcon;
    dot?: "ok" | "warn" | "idle";
  }> = [
    {
      id: "general",
      label: "常规与目录",
      hint: "工程根目录、可选平台、自启",
      icon: FolderOpenIcon,
      dot: health.nas ? "ok" : "warn",
    },
    {
      id: "accounts",
      label: "平台账号与登录",
      hint: "扫码登录、同步历史作品与粉丝",
      icon: UsersThreeIcon,
      dot: loginStat.warn ? "warn" : anyLoggedIn ? "ok" : "idle",
    },
    {
      id: "browser",
      label: "浏览器与发布助手",
      hint: "内置自研插件、专用 Chrome",
      icon: PuzzlePieceIcon,
      dot: plugin?.installed ? "ok" : "warn",
    },
    {
      id: "integrations",
      label: "AI 与数据集成",
      hint: "大模型、DataXAPI、飞书、MCP",
      icon: CpuIcon,
      dot: rtView?.agent.configured ? "ok" : "idle",
    },
    {
      id: "security",
      label: "远程安全与日志",
      hint: "访问口令、穿透安全、动态记录",
      icon: LockKeyIcon,
      dot: hasWebKey ? "ok" : "idle",
    },
  ];

  return (
    <div className="ops-page sys-page">
      <Notice
        message={error}
        error
        onClose={() => setError("")}
        onOpenPluginGuide={() => setGuideOpen(true)}
      />
      <Notice message={notice} onClose={() => setNotice("")} />

      {/* 顶部可点击健康概览条 */}
      <div className="ops-grid-4 sys-kpi-strip">
        <button
          type="button"
          className={`ops-panel ops-tile sys-kpi-btn${tab === "general" ? " is-active" : ""}`}
          onClick={() => setTab("general")}
        >
          <div className="lab">工程根目录</div>
          <div className="val">{health.nas ? "已就绪" : "待选择"}</div>
          <div className="sub" title={health.resolvedRootPath || health.rootPath}>
            {health.rootPath || "./data/videos"}
          </div>
        </button>

        <button
          type="button"
          className={`ops-panel ops-tile sys-kpi-btn${tab === "browser" ? " is-active" : ""}`}
          onClick={() => (plugin?.installed ? setTab("browser") : setGuideOpen(true))}
        >
          <div className="lab">麦田发布助手</div>
          <div className="val">{plugin?.installed ? "已启用" : "待启用"}</div>
          <div className="sub">
            {plugin?.installed
              ? `${plugin.source === "local" ? "内置/本地插件" : "Chrome 商店版"}${plugin.version ? ` v${plugin.version}` : ""}`
              : plugin?.builtinDir
                ? "点击一键启用内置插件"
                : "点击查看 10 秒安装向导"}
          </div>
        </button>

        <button
          type="button"
          className={`ops-panel ops-tile sys-kpi-btn${tab === "accounts" ? " is-active" : ""}`}
          onClick={() => setTab("accounts")}
        >
          <div className="lab">平台登录态</div>
          <div className="val">{loginStat.value}</div>
          <div className="sub">
            {loginStat.note}
            {health.doctorDay ? ` · ${health.doctorDay}` : ""}
          </div>
        </button>

        <button
          type="button"
          className={`ops-panel ops-tile sys-kpi-btn${tab === "integrations" ? " is-active" : ""}`}
          onClick={() => setTab("integrations")}
        >
          <div className="lab">AI 创作助手</div>
          <div className="val">
            {rtView?.agent.configured ? "已就绪" : "未配置"}
          </div>
          <div className="sub">
            {rtView?.agent.configured
              ? `${rtView.agent.provider} / ${rtView.agent.model}`
              : "配置 API Key 后启用对话"}
          </div>
        </button>
      </div>

      {/* 首次配置快速上手引导条（根据使用意图动态展示） */}
      {showQuickStart ? (
        <section className="ops-panel sys-onboard-bar">
          <div className="sys-onboard-head">
            <div>
              <strong>
                快速上手 · 只需 {setupTotal} 步跑通麦田
                {isMonitorOnly ? "（数据监控模式）" : ""}
              </strong>
              <span>
                已完成 {setupDoneCount} / {setupTotal}，高级参数已默认收起，无需逐项填写。
              </span>
            </div>
          </div>
          <div className="sys-onboard-steps">
            {!isMonitorOnly ? (
              <div className={`sys-step${health.nas ? " is-done" : ""}`}>
                <span className="sys-step-num">
                  {health.nas ? <CheckCircleIcon size={15} weight="fill" /> : "1"}
                </span>
                <div className="sys-step-copy">
                  <b>确认视频工程根目录</b>
                  <small>
                    {health.nas
                      ? `已就绪（${health.rootPath || "./data/videos"}）`
                      : "默认 ./data/videos，可随时更换"}
                  </small>
                </div>
                {!health.nas ? (
                  <Button size="sm" onClick={() => setTab("general")}>
                    去选择
                  </Button>
                ) : null}
              </div>
            ) : null}

            <div className={`sys-step${plugin?.installed ? " is-done" : ""}`}>
              <span className="sys-step-num">
                {plugin?.installed ? (
                  <CheckCircleIcon size={15} weight="fill" />
                ) : isMonitorOnly ? (
                  "1"
                ) : (
                  "2"
                )}
              </span>
              <div className="sys-step-copy">
                <b>启用麦田发布助手</b>
                <small>
                  {plugin?.installed
                    ? "已启用"
                    : isMonitorOnly
                      ? "负责检查登录态与采集粉丝/历史作品数据"
                      : "负责自动填表、检查登录和采集作品数据"}
                </small>
              </div>
              {!plugin?.installed ? (
                plugin?.builtinDir && !demo ? (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => void useBuiltinPlugin()}
                  >
                    一键启用
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" onClick={() => setGuideOpen(true)}>
                    查看向导
                  </Button>
                )
              ) : null}
            </div>

            <div className={`sys-step${anyLoggedIn ? " is-done" : ""}`}>
              <span className="sys-step-num">
                {anyLoggedIn ? (
                  <CheckCircleIcon size={15} weight="fill" />
                ) : isMonitorOnly ? (
                  "2"
                ) : (
                  "3"
                )}
              </span>
              <div className="sys-step-copy">
                <b>登录创作者平台账号</b>
                <small>
                  {isMonitorOnly
                    ? "登录后即可同步粉丝趋势与历史作品"
                    : "登录后可自动填表、采粉丝与同步历史作品"}
                </small>
              </div>
              <Button size="sm" onClick={() => setTab("accounts")}>
                去登录
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      {/* 左右分栏主区域 */}
      <div className="sys-shell">
        <aside className="sys-nav" aria-label="系统设置分组">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`sys-nav-item${active ? " is-active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => setTab(item.id)}
              >
                <span className="sys-nav-icon">
                  <Icon size={18} weight={active ? "duotone" : "regular"} />
                </span>
                <span className="sys-nav-text">
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
                {item.dot ? (
                  <span className={`sys-dot is-${item.dot}`} aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </aside>

        <div className="sys-main">
          {/* ── 1. 常规与目录 ───────────────────────────────────────── */}
          {tab === "general" ? (
            <>
              <section className="ops-panel sys-card">
                <div className="ops-panel-head">
                  <div>
                    <h3>常规与工程目录</h3>
                    <p>这里只需填 2 项常用配置；保存后写入 SQLite 立即生效，无需重启服务。</p>
                  </div>
                  {coreForm ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => setAdvModal("publish")}
                    >
                      <SlidersHorizontalIcon size={14} /> 高级发布设置
                    </Button>
                  ) : null}
                </div>

                {coreForm ? (
                  <form
                    className="sys-form"
                    onSubmit={(event) => void saveGeneral(event)}
                  >
                    <label className="ops-field">
                      <span className="ops-field-label">工作台名称</span>
                      <input
                        className="ops-form-input"
                        style={{ maxWidth: 360 }}
                        value={coreForm.name}
                        disabled={busy}
                        onChange={(e) =>
                          setCoreForm({ ...coreForm, name: e.target.value })
                        }
                      />
                      <span className="ops-field-hint">显示在网页标题、手机小组件与飞书通知里。</span>
                    </label>

                    <div className="ops-field">
                      <span className="ops-field-label">视频工程根目录</span>
                      <PathPickerInput
                        mode="directory"
                        title="选择视频工程根目录"
                        placeholder="./data/videos（默认软件内目录，也可手填或点选其他位置）"
                        value={coreForm.rootPath}
                        disabled={busy}
                        demo={demo}
                        onChange={(next) =>
                          setCoreForm({ ...coreForm, rootPath: next })
                        }
                      />
                      <span className="ops-field-hint">
                        默认使用相对路径 <code>./data/videos</code>（自动创建，开箱即用；留空保存即恢复默认）。
                        {health.resolvedRootPath ? (
                          <>
                            {" "}实际路径：<code>{health.resolvedRootPath}</code>
                          </>
                        ) : null}
                      </span>
                    </div>

                    <div className="ops-field">
                      <span className="ops-field-label">额外扩展平台（默认已包含 B站、抖音、小红书、视频号、YouTube、X、Instagram、Threads）</span>
                      <div className="sys-switch-grid">
                        <div className="sys-switch-tile">
                          <AppleSwitch
                            checked={coreForm.optKuaishou}
                            disabled={busy}
                            onChange={(checked) =>
                              setCoreForm({ ...coreForm, optKuaishou: checked })
                            }
                            label="启用快手"
                            hint="只填写，人工点发布"
                          />
                        </div>
                        <div className="sys-switch-tile">
                          <AppleSwitch
                            checked={coreForm.optZhihu}
                            disabled={busy}
                            onChange={(checked) =>
                              setCoreForm({ ...coreForm, optZhihu: checked })
                            }
                            label="启用知乎视频"
                            hint="只填写，人工点发布"
                          />
                        </div>
                        <div className="sys-switch-tile">
                          <AppleSwitch
                            checked={coreForm.optWechat}
                            disabled={busy}
                            onChange={(checked) =>
                              setCoreForm({ ...coreForm, optWechat: checked })
                            }
                            label="启用公众号"
                            hint="只填写，人工点发布"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="sys-form-actions">
                      <Button type="submit" size="sm" variant="primary" disabled={busy || demo}>
                        {busy ? "保存中…" : "保存常规设置"}
                      </Button>
                      <span className="ops-field-hint">
                        采样间隔（{coreForm.sampleHours}h）、保活周期（{coreForm.keepAliveMinutes}m）与分批上传编排已收进右上角「高级发布设置」。
                      </span>
                    </div>
                  </form>
                ) : (
                  <p className="ops-field-hint">正在读取配置…</p>
                )}
              </section>

              {autostart ? (
                <section className="ops-panel sys-inline-banner">
                  <div className="row" style={{ gap: 12 }}>
                    <PowerIcon size={22} weight="duotone" color="var(--accent)" />
                    <div>
                      <strong style={{ fontSize: 14 }}>
                        本机登录自启（
                        {autostart.platform === "win32"
                          ? "Windows 计划任务"
                          : autostart.platform === "darwin"
                            ? "macOS launchd"
                            : autostart.platform}
                        ）
                      </strong>
                      <div className="ops-field-hint">{autostart.detail}</div>
                    </div>
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <StatusChip
                      state={autostart.installed ? "ok" : "idle"}
                      label={autostart.installed ? `已启用 · ${autostart.state}` : "未启用"}
                    />
                    {autostart.command ? (
                      <Button
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard.writeText(autostart.command).then(() => {
                            setNotice("已复制开机自启脚本命令");
                          });
                        }}
                      >
                        <CopyIcon size={13} /> 复制命令
                      </Button>
                    ) : null}
                    {!demo && autostart.supported ? (
                      <Button
                        size="sm"
                        variant={autostart.installed ? "default" : "primary"}
                        disabled={busy}
                        onClick={() => void toggleAutostart(!autostart.installed)}
                      >
                        {autostart.installed ? "关闭自启" : "一键开启"}
                      </Button>
                    ) : null}
                  </div>
                </section>
              ) : null}
            </>
          ) : null}

          {/* ── 2. 平台账号与登录 ───────────────────────────────────── */}
          {tab === "accounts" ? (
            <>
              <section className="ops-panel sys-info-callout">
                <div className="sys-info-callout-icon">
                  <InfoIcon size={18} weight="duotone" />
                </div>
                <div className="sys-info-callout-body">
                  <strong>登录后就能自动采集历史作品吗？</strong>
                  <p>
                    在下方登录各平台后：<b>所有已启用平台</b>都支持自动填表与检查掉线，
                    <b>10 个平台</b>支持采集粉丝数；<b>历史作品全量同步</b>目前支持{" "}
                    <b>B站（含多账号）、抖音、小红书</b>——登录完后点右侧「立即同步历史作品」，即可在「流量与粉丝 → 账号作品」查看，并自动按标题与发布时间回填对应发布任务的平台链接，也可在 AI 对话里输入{" "}
                    <code>@</code> 引用分析。
                  </p>
                </div>
                <div className="row wrap" style={{ gap: 8, flexShrink: 0 }}>
                  {!demo ? (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void runAccountWorksSync()}
                      >
                        <ArrowsClockwiseIcon size={14} /> 立即同步历史作品
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void runMatchAccountLinks()}
                      >
                        匹配发布链接
                      </Button>
                    </>
                  ) : null}
                  <Button size="sm" onClick={() => onNavigate("traffic")}>
                    查看账号作品 <ArrowRightIcon size={13} />
                  </Button>
                </div>
              </section>

              {/* 当前画像关联账号概览 */}
              <section className="ops-panel sys-card">
                <div className="ops-panel-head" style={{ marginBottom: 10 }}>
                  <div>
                    <h3>
                      <UserCircleIcon
                        size={17}
                        weight="duotone"
                        style={{ verticalAlign: "-3px", marginRight: 6 }}
                      />
                      当前画像已关联的自有账号
                      {currentPersona ? `（${currentPersona.name}）` : ""}
                    </h3>
                    <p>
                      画像账号用于归属定位与 AI 建议上下文；下方「平台登录与开关」是专用 Chrome 的真实登录态（目前单套默认登录态全局共用，B站支持额外多账号隔离目录）。
                    </p>
                  </div>
                  <Button size="sm" onClick={() => onNavigate("personas")}>
                    管理画像账号 <ArrowRightIcon size={13} />
                  </Button>
                </div>
                {personaAccounts.length ? (
                  <div className="sys-own-list">
                    {personaAccounts.map((acc) => (
                      <div className="sys-own-pill" key={acc.id}>
                        <PlatformLogo platform={acc.platform} size={18} />
                        <span>
                          <b>{acc.displayName || PLATFORM_LABELS[acc.platform]}</b>
                          <small>
                            {PLATFORM_LABELS[acc.platform]}
                            {acc.uid ? ` · UID ${acc.uid}` : ""}
                          </small>
                        </span>
                        <StatusChip
                          state={acc.enabled ? "ok" : "off"}
                          label={acc.enabled ? "启用" : "停用"}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="ops-inline-empty" style={{ minHeight: 72 }}>
                    <span>当前画像尚未登记自有账号，可在「创作画像」页先关联你的各平台账号。</span>
                  </div>
                )}
              </section>

              {/* 平台登录与开关 */}
              <section className="ops-panel sys-card">
                <div className="ops-panel-head">
                  <div>
                    <h3>平台登录与开关</h3>
                    <p>
                      所有平台共用专用 Chrome 独立资料目录；国内平台永远停在「等你点发布」。
                    </p>
                  </div>
                  {!demo ? (
                    <div className="row wrap" style={{ gap: 6 }}>
                      <Button size="sm" disabled={busy} onClick={() => void runDoctor()}>
                        <ArrowsClockwiseIcon size={14} /> 全部体检
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void runFollowers()}>
                        采集粉丝
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void runMetrics()}>
                        采集期数流量
                      </Button>
                    </div>
                  ) : null}
                </div>

                {coreForm ? (
                  <div className="sys-sub-toggle">
                    <AppleSwitch
                      checked={coreForm.accountTrafficAuto}
                      disabled={busy || demo}
                      onChange={(checked) => {
                        setCoreForm({ ...coreForm, accountTrafficAuto: checked });
                        void saveSettings(
                          { accountTrafficAuto: checked },
                          checked
                            ? "已开启：每日采数时自动同步 B站/抖音/小红书 历史作品"
                            : "已关闭历史作品自动同步（仍可手动点击同步）",
                        );
                      }}
                      label="每日采数时自动同步历史账号作品"
                      hint="支持 B站、抖音、小红书；首次建议先扫码登录再手动同步一次"
                    />
                  </div>
                ) : null}

                <div>
                  {health.platforms.map((platform) => {
                    const state = platform.disabled
                      ? "off"
                      : platform.state === "ok"
                        ? "published"
                        : platform.state === "out"
                          ? "not_logged_in"
                          : "idle";
                    const label = platform.disabled
                      ? "已停用"
                      : platform.state === "ok"
                        ? "已登录"
                        : platform.state === "out"
                          ? "未登录"
                          : "未检查";
                    const note = platform.disabled
                      ? "停用期间跳过发布、体检与采数"
                      : platform.reason ||
                        (platform.day ? `上次检查 ${platform.day}` : "点击右侧「去登录」在专用 Chrome 扫码");
                    const canAct = !platform.id.includes("@");
                    const hasWorks = WORKS_SYNC_PLATFORMS.has(platform.id);
                    const hasFans = FOLLOWER_SYNC_PLATFORMS.has(platform.id);
                    return (
                      <div
                        key={platform.id}
                        className={`ops-prow${platform.disabled ? " is-off" : ""}`}
                      >
                        <LegacyLogo platform={platform.id} size={24} />
                        <div className="ops-prow-name">
                          <div className="row wrap" style={{ gap: 6 }}>
                            <strong>{platform.name}</strong>
                            {hasFans ? (
                              <span className="sys-cap-tag">粉丝</span>
                            ) : null}
                            {hasWorks ? (
                              <span className="sys-cap-tag is-accent">历史作品</span>
                            ) : null}
                          </div>
                          <small>{note}</small>
                        </div>
                        <StatusChip state={state} label={label} />
                        {!platform.disabled && canAct && !demo ? (
                          <>
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => void runDoctor([platform.id])}
                            >
                              检查
                            </Button>
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => void runLogin([platform.id])}
                            >
                              {platform.state === "ok" ? "打开后台" : "去登录"}
                            </Button>
                          </>
                        ) : null}
                        {canAct ? (
                          <AppleSwitch
                            checked={!platform.disabled}
                            disabled={busy}
                            onChange={(enabled) => togglePlatform(platform.id, enabled)}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 附加账号配置：X handle + B站多账号 */}
              <div className="ops-grid-2">
                {coreForm ? (
                  <section className="ops-panel sys-card">
                    <div className="ops-panel-head" style={{ marginBottom: 4 }}>
                      <div>
                        <h3>X（Twitter）账号标识</h3>
                        <p>仅用于采集 X 粉丝数，无需填 @ 符号。</p>
                      </div>
                    </div>
                    <div className="row" style={{ gap: 8 }}>
                      <input
                        className="ops-form-input"
                        placeholder="例如 your_handle"
                        value={coreForm.xHandle}
                        disabled={busy || demo}
                        onChange={(e) =>
                          setCoreForm({ ...coreForm, xHandle: e.target.value })
                        }
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy || demo}
                        onClick={() =>
                          void saveSettings(
                            { xHandle: coreForm.xHandle.trim().replace(/^@+/, "") },
                            "X 账号 handle 已保存",
                          )
                        }
                      >
                        保存
                      </Button>
                    </div>
                  </section>
                ) : null}

                <section className="ops-panel sys-card">
                  <details open={accounts.length > 0}>
                    <summary className="sys-details-summary">
                      <span>
                        <strong>B站多账号作品监控</strong>
                        <small>独立目录登录，只采历史作品，不创建待发布任务（当前 {accounts.length} 个）</small>
                      </span>
                    </summary>
                    <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
                      {accounts.length ? (
                        accounts.map((account, index) => (
                          <div className="ops-account-row" key={account.id || index}>
                            <input
                              className="ops-form-input"
                              style={{ flex: "1 1 120px" }}
                              placeholder="账号名称"
                              value={account.name}
                              onChange={(e) =>
                                setAccounts((prev) =>
                                  prev.map((row, i) =>
                                    i === index ? { ...row, name: e.target.value } : row,
                                  ),
                                )
                              }
                            />
                            {account.uid ? (
                              <span className="faint" style={{ fontSize: 11.5 }}>
                                UID {account.uid}
                              </span>
                            ) : null}
                            <AppleSwitch
                              checked={account.enabled}
                              onChange={(enabled) =>
                                setAccounts((prev) =>
                                  prev.map((row, i) =>
                                    i === index ? { ...row, enabled } : row,
                                  ),
                                )
                              }
                            />
                            {!demo && account.name ? (
                              <Button
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void runAccountLogin(`bilibili@${account.id}`)
                                }
                              >
                                登录
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label="删除账号"
                              onClick={() =>
                                setAccounts((prev) => prev.filter((_, i) => i !== index))
                              }
                            >
                              <TrashIcon size={14} />
                            </Button>
                          </div>
                        ))
                      ) : (
                        <p className="ops-field-hint" style={{ margin: 0 }}>
                          默认已采集主登录的 B站账号；如有小号/矩阵号可点下方添加。
                        </p>
                      )}
                      <div className="row wrap" style={{ gap: 8 }}>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            setAccounts((prev) => [
                              ...prev,
                              {
                                id: `bili_${Date.now().toString(36)}`,
                                name: "",
                                uid: "",
                                enabled: true,
                              },
                            ])
                          }
                        >
                          <PlusIcon size={14} /> 添加 B站账号
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={busy || demo}
                          onClick={saveAccounts}
                        >
                          保存账号列表
                        </Button>
                      </div>
                    </div>
                  </details>
                </section>
              </div>
            </>
          ) : null}

          {/* ── 3. 浏览器与发布助手 ─────────────────────────────────── */}
          {tab === "browser" ? (
            <>
              <section className="ops-panel sys-card">
                <div className="ops-panel-head">
                  <div>
                    <h3>麦田发布助手负责什么？</h3>
                    <p>
                      它是麦田自带的浏览器扩展，让中控能安全地操作专用 Chrome 的创作者后台。
                    </p>
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <StatusChip
                      state={plugin?.installed ? "ok" : "awaiting_user"}
                      label={
                        plugin?.installed
                          ? `已启用${plugin.version ? ` v${plugin.version}` : ""}`
                          : "尚未启用"
                      }
                    />
                    {coreForm ? (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => setAdvModal("browser")}
                      >
                        <SlidersHorizontalIcon size={14} /> 高级浏览器设置
                      </Button>
                    ) : null}
                  </div>
                </div>

                <PluginCapabilitiesGrid />

                {plugin?.installed && plugin.dir ? (
                  <div className="sys-active-plugin">
                    <CheckCircleIcon size={16} weight="fill" color="var(--good)" />
                    <div>
                      <strong>
                        当前使用：{plugin.source === "local" ? "本地 / 内置自研插件" : "Chrome 应用商店版"}
                        {plugin.version ? `（v${plugin.version}）` : ""}
                      </strong>
                      <code className="sys-code-path">{plugin.dir}</code>
                    </div>
                    <Button size="sm" disabled={busy} onClick={() => void load()}>
                      <ArrowsClockwiseIcon size={13} /> 重新检测
                    </Button>
                  </div>
                ) : null}

                {/* 一键启用内置自研插件 */}
                {plugin?.builtinDir ? (
                  <div className="sys-guide-opt is-recommended">
                    <div className="sys-guide-opt-head">
                      <div>
                        <span className="sys-badge-rec">
                          <SparkleIcon size={11} weight="fill" /> 仓库内置自研扩展 · apps/extension
                        </span>
                        <h4>一键启用内置「麦田发布助手」{plugin.builtinVersion ? `v${plugin.builtinVersion}` : ""}</h4>
                        <p>
                          直接使用本仓库 <code>apps/extension</code> 源码构建的扩展目录，无需访问 Chrome 商店；后续自研新增平台适配后执行 <code>pnpm --filter @maitian/extension build</code> 即可生效。
                        </p>
                        <code className="sys-code-path">{plugin.builtinDir}</code>
                      </div>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={
                          busy ||
                          demo ||
                          (plugin.installed && plugin.dir === plugin.builtinDir)
                        }
                        onClick={() => void useBuiltinPlugin()}
                      >
                        <PuzzlePieceIcon size={14} />
                        {plugin.installed && plugin.dir === plugin.builtinDir
                          ? "当前已启用"
                          : "一键启用内置插件"}
                      </Button>
                    </div>
                  </div>
                ) : null}

                {coreForm ? (
                  <form
                    className="sys-form"
                    onSubmit={(event) => void saveBrowserBasic(event)}
                  >
                    <div className="ops-grid-2">
                      <label className="ops-field">
                        <span className="ops-field-label">插件来源</span>
                        <select
                          className="ops-form-select"
                          value={coreForm.plugin}
                          disabled={busy}
                          onChange={(e) =>
                            setCoreForm({ ...coreForm, plugin: e.target.value })
                          }
                        >
                          <option value="local">local（本地 / 内置自研目录，推荐）</option>
                          <option value="store">store（Chrome 应用商店版）</option>
                        </select>
                      </label>
                      <div className="ops-field">
                        <span className="ops-field-label">专用 Chrome 状态</span>
                        <div className="sys-status-box">
                          <StatusChip
                            state={health.chrome ? "ok" : "idle"}
                            label={health.chrome ? "运行中" : "待命（需要时自动启动）"}
                          />
                          <small>
                            驱动：{coreForm.driver} · 端口：{coreForm.chromePort}
                          </small>
                        </div>
                      </div>
                    </div>

                    {coreForm.plugin === "local" || coreForm.pluginDir ? (
                      <div className="ops-field">
                        <span className="ops-field-label">本地插件目录（pluginDir）</span>
                        <PathPickerInput
                          mode="directory"
                          title="选择本地发布助手插件目录"
                          placeholder="选择包含 manifest.json 和 lib/publish.js 的文件夹"
                          value={coreForm.pluginDir}
                          disabled={busy}
                          demo={demo}
                          onChange={(next) =>
                            setCoreForm({ ...coreForm, pluginDir: next })
                          }
                        />
                        <span className="ops-field-hint">
                          如在 Chrome / Edge 侧边栏手动调试，可在 <code>edge://extensions</code> 打开开发人员模式并加载该目录。
                        </span>
                      </div>
                    ) : null}

                    <div className="sys-form-actions">
                      <Button type="submit" size="sm" variant="primary" disabled={busy || demo}>
                        {busy ? "保存中…" : "保存插件配置"}
                      </Button>
                      {!demo ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => void openPluginStore()}
                        >
                          在专用 Chrome 打开商店安装
                        </Button>
                      ) : null}
                      {plugin?.storeUrl ? (
                        <a
                          href={plugin.storeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="sys-ext-link"
                        >
                          查看商店页 <ArrowSquareOutIcon size={13} />
                        </a>
                      ) : null}
                    </div>
                  </form>
                ) : null}
              </section>
            </>
          ) : null}

          {/* ── 4. AI 与数据集成 ────────────────────────────────────── */}
          {tab === "integrations" ? (
            <>
              {rtView ? (
                <form
                  style={{ display: "grid", gap: 16 }}
                  onSubmit={(event) => void saveRuntimeConfig(event)}
                >
                  <section className="ops-panel sys-card">
                    <div className="ops-panel-head">
                      <div>
                        <h3>
                          <CpuIcon
                            size={16}
                            style={{ verticalAlign: "-2px", marginRight: 6 }}
                          />
                          AI 创作模型（Agent）
                        </h3>
                        <p>
                          用于「AI 对话」、内容库改稿建议与引用分析；密钥仅保存在本机 SQLite 并热更新生效。
                          {demo ? "（演示模式不可修改真实密钥）" : ""}
                        </p>
                      </div>
                      <StatusChip
                        state={rtView.agent.configured ? "ok" : "idle"}
                        label={rtView.agent.configured ? "已就绪" : "未配置"}
                      />
                    </div>

                    <div className="ops-grid-2">
                      <AiProviderPicker
                        provider={rtForm.agentProvider}
                        model={rtForm.agentModel}
                        baseUrl={rtForm.agentBaseUrl}
                        disabled={busy || demo}
                        onSelectPreset={({
                          provider,
                          model,
                          baseUrl,
                          apiFormat,
                          openAdvanced,
                        }) => {
                          setRtForm((prev) => ({
                            ...prev,
                            agentProvider: provider,
                            agentModel: model,
                            agentBaseUrl: baseUrl,
                            agentApiFormat: apiFormat,
                          }));
                          if (openAdvanced) setAgentAdvOpen(true);
                        }}
                      />
                      <AiApiFormatPicker
                        value={rtForm.agentApiFormat}
                        disabled={busy || demo}
                        onChange={(agentApiFormat) =>
                          setRtForm({
                            ...rtForm,
                            agentApiFormat,
                          })
                        }
                      />
                    </div>

                    {activePreset?.note ? (
                      <span className="ops-field-hint" style={{ marginTop: -4 }}>
                        {activePreset.note}
                      </span>
                    ) : activePreset?.baseUrl ? (
                      <span className="ops-field-hint" style={{ marginTop: -4 }}>
                        默认接口地址：<code>{activePreset.baseUrl}</code>（中转站可在下方高级选项修改）
                      </span>
                    ) : null}

                    <div className="ops-grid-2">
                      <div className="ops-field">
                        <span className="ops-field-label">
                          模型名称（支持下拉选择或手动输入）
                        </span>
                        <AiModelCombobox
                          value={rtForm.agentModel}
                          models={activePreset?.models ?? []}
                          disabled={busy || demo}
                          placeholder="如 deepseek-flash / gpt-6.2-sol / glm-5.4"
                          onChange={(nextModel) =>
                            setRtForm((prev) => ({ ...prev, agentModel: nextModel }))
                          }
                        />
                      </div>
                      <div className="ops-field">
                        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                          <span className="ops-field-label">
                            API Key（{rtView.agent.apiKeyMasked || (activePreset?.local ? "本地可选" : "未设")}）
                          </span>
                          {rtView.agent.apiKeyConfigured && !demo ? (
                            <button
                              type="button"
                              className="ui-text-button"
                              style={{
                                fontSize: 11.5,
                                color: rtForm.clearAgentKey ? "var(--crit)" : undefined,
                              }}
                              onClick={() =>
                                setRtForm({
                                  ...rtForm,
                                  clearAgentKey: !rtForm.clearAgentKey,
                                  agentApiKey: "",
                                })
                              }
                            >
                              {rtForm.clearAgentKey ? "撤销清除" : "清除"}
                            </button>
                          ) : null}
                        </div>
                        <input
                          type="password"
                          autoComplete="off"
                          className="ops-form-input"
                          placeholder={
                            rtForm.clearAgentKey
                              ? "保存后将清除覆盖密钥"
                              : rtView.agent.apiKeyConfigured
                                ? "已配置，留空保持不变"
                                : activePreset?.local
                                  ? "本地服务一般无需填写（可选）"
                                  : "粘贴你的 API Key"
                          }
                          value={rtForm.agentApiKey}
                          disabled={busy || demo || rtForm.clearAgentKey}
                          onChange={(e) =>
                            setRtForm({ ...rtForm, agentApiKey: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    <details
                      className="sys-fold"
                      open={agentAdvOpen || activePreset?.id === "custom"}
                      onToggle={(event) => setAgentAdvOpen(event.currentTarget.open)}
                    >
                      <summary>高级连接选项（自定义 / 中转站 Base URL）</summary>
                      <div className="sys-fold-body">
                        <label className="ops-field">
                          <span className="ops-field-label">Base URL（可选）</span>
                          <input
                            className="ops-form-input"
                            placeholder={
                              activePreset?.baseUrlPlaceholder ||
                              activePreset?.baseUrl ||
                              "留空使用所选供应商官方地址"
                            }
                            value={rtForm.agentBaseUrl}
                            disabled={busy || demo}
                            onChange={(e) =>
                              setRtForm({ ...rtForm, agentBaseUrl: e.target.value })
                            }
                          />
                        </label>
                      </div>
                    </details>
                  </section>

                  <section className="ops-panel sys-card">
                    <div className="ops-panel-head">
                      <div>
                        <h3>
                          <DatabaseIcon
                            size={16}
                            style={{ verticalAlign: "-2px", marginRight: 6 }}
                          />
                          DataXAPI（情报发现与对标采集）
                        </h3>
                        <p>
                          仅在使用「情报流 / 对标账号 / 链接导入」拉取公开平台数据时需要。{" "}
                          <a
                            href="https://dataxapi.com/zh/console/keys/"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="sys-ext-link"
                            style={{ marginLeft: 4 }}
                          >
                            API Key：范围、上限和到期 | DataXAPI 控制台
                            <ArrowSquareOutIcon size={13} />
                          </a>
                        </p>
                      </div>
                      <StatusChip
                        state={rtView.datax.apiKeyConfigured ? "ok" : "idle"}
                        label={rtView.datax.apiKeyConfigured ? "已配置" : "未配置"}
                      />
                    </div>

                    <div className="ops-grid-2">
                      <div className="ops-field">
                        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                          <span className="ops-field-label">
                            DataXAPI Key（{rtView.datax.apiKeyMasked || "未设"}）
                          </span>
                          {rtView.datax.apiKeyConfigured && !demo ? (
                            <button
                              type="button"
                              className="ui-text-button"
                              style={{
                                fontSize: 11.5,
                                color: rtForm.clearDataxKey ? "var(--crit)" : undefined,
                              }}
                              onClick={() =>
                                setRtForm({
                                  ...rtForm,
                                  clearDataxKey: !rtForm.clearDataxKey,
                                  dataxApiKey: "",
                                })
                              }
                            >
                              {rtForm.clearDataxKey ? "撤销清除" : "清除"}
                            </button>
                          ) : null}
                        </div>
                        <input
                          type="password"
                          autoComplete="off"
                          className="ops-form-input"
                          placeholder={
                            rtForm.clearDataxKey
                              ? "保存后将清除"
                              : rtView.datax.apiKeyConfigured
                                ? "已配置，留空保持不变"
                                : "留空则暂不启用外部采集"
                          }
                          value={rtForm.dataxApiKey}
                          disabled={busy || demo || rtForm.clearDataxKey}
                          onChange={(e) =>
                            setRtForm({ ...rtForm, dataxApiKey: e.target.value })
                          }
                        />
                      </div>
                      <label className="ops-field">
                        <span className="ops-field-label">每日预算上限（USD）</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          className="ops-form-input"
                          value={rtForm.dataxDailyBudget}
                          disabled={busy || demo}
                          onChange={(e) =>
                            setRtForm({ ...rtForm, dataxDailyBudget: e.target.value })
                          }
                        />
                      </label>
                    </div>

                    <details className="sys-fold">
                      <summary>高级采集参数（Base URL、请求间隔、超时）与 MCP 外部接入</summary>
                      <div className="sys-fold-body ops-grid-2">
                        <label className="ops-field">
                          <span className="ops-field-label">DataXAPI Base URL</span>
                          <input
                            className="ops-form-input"
                            value={rtForm.dataxBaseUrl}
                            disabled={busy || demo}
                            onChange={(e) =>
                              setRtForm({ ...rtForm, dataxBaseUrl: e.target.value })
                            }
                          />
                        </label>
                        <div className="ops-field">
                          <span className="ops-field-label">最小间隔 (ms) / 超时 (ms)</span>
                          <div className="row" style={{ gap: 8 }}>
                            <input
                              type="number"
                              min={0}
                              className="ops-form-input"
                              aria-label="最小间隔"
                              value={rtForm.dataxMinInterval}
                              disabled={busy || demo}
                              onChange={(e) =>
                                setRtForm({ ...rtForm, dataxMinInterval: e.target.value })
                              }
                            />
                            <input
                              type="number"
                              min={1000}
                              className="ops-form-input"
                              aria-label="超时毫秒"
                              value={rtForm.dataxTimeout}
                              disabled={busy || demo}
                              onChange={(e) =>
                                setRtForm({ ...rtForm, dataxTimeout: e.target.value })
                              }
                            />
                          </div>
                        </div>
                        <div className="ops-field" style={{ gridColumn: "1 / -1" }}>
                          <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                            <span className="ops-field-label">
                              MCP 访问令牌（端点 <code>{rtView.mcp.url}</code> ·{" "}
                              {rtView.mcp.tokenRequired
                                ? rtView.mcp.tokenMasked || "已加锁"
                                : "本机开放"}
                              ）
                            </span>
                            <div className="row" style={{ gap: 8 }}>
                              <button
                                type="button"
                                className="ui-text-button"
                                style={{ fontSize: 11.5 }}
                                onClick={() => {
                                  void navigator.clipboard
                                    .writeText(rtView.mcp.url)
                                    .then(() => setNotice("已复制 MCP 端点地址"));
                                }}
                              >
                                复制端点
                              </button>
                              {rtView.mcp.tokenRequired && !demo ? (
                                <button
                                  type="button"
                                  className="ui-text-button"
                                  style={{
                                    fontSize: 11.5,
                                    color: rtForm.clearMcpToken ? "var(--crit)" : undefined,
                                  }}
                                  onClick={() =>
                                    setRtForm({
                                      ...rtForm,
                                      clearMcpToken: !rtForm.clearMcpToken,
                                      mcpToken: "",
                                    })
                                  }
                                >
                                  {rtForm.clearMcpToken ? "撤销清除" : "清除"}
                                </button>
                              ) : null}
                            </div>
                          </div>
                          <input
                            type="password"
                            autoComplete="off"
                            className="ops-form-input"
                            placeholder={
                              rtForm.clearMcpToken
                                ? "保存后将移除 MCP 令牌要求"
                                : "可选，留空保持不变"
                            }
                            value={rtForm.mcpToken}
                            disabled={busy || demo || rtForm.clearMcpToken}
                            onChange={(e) =>
                              setRtForm({ ...rtForm, mcpToken: e.target.value })
                            }
                          />
                          <span className="ops-field-hint">
                            附件配额（环境变量）：单张 {rtView.attachments.maxFileMb} MB · 单会话{" "}
                            {rtView.attachments.maxConversationMb} MB · 单画像{" "}
                            {rtView.attachments.maxTotalMb} MB
                          </span>
                        </div>
                      </div>
                    </details>

                    {!demo ? (
                      <div className="sys-form-actions">
                        <Button type="submit" size="sm" variant="primary" disabled={busy}>
                          {busy ? "保存中…" : "保存并热更新"}
                        </Button>
                        <span className="ops-field-hint">
                          来源：{rtView.agent.apiKeySource === "override" ? "页面覆盖" : rtView.agent.apiKeySource === "env" ? ".env" : "未设置"}，保存后立即生效。
                        </span>
                      </div>
                    ) : null}
                  </section>
                </form>
              ) : null}

              <section className="ops-panel sys-card">
                <div className="ops-panel-head">
                  <div>
                    <h3>
                      <BellRingingIcon
                        size={16}
                        style={{ verticalAlign: "-2px", marginRight: 6 }}
                      />
                      飞书机器人通知（可选）
                    </h3>
                    <p>推送开跑进度、等你点发布提醒、登录掉线告警与 1/3/7 天复盘。</p>
                  </div>
                  <StatusChip
                    state={feishuConfigured ? "ok" : "idle"}
                    label={feishuConfigured ? "已配置" : "未配置"}
                  />
                </div>

                <div className="ops-field">
                  <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                    <span className="ops-field-label">Webhook 地址</span>
                    {feishuConfigured ? (
                      <button
                        type="button"
                        className="ui-text-button"
                        style={{
                          fontSize: 11.5,
                          color: clearFeishu ? "var(--crit)" : undefined,
                        }}
                        onClick={() => {
                          setClearFeishu((v) => !v);
                          setFeishuWebhook("");
                        }}
                      >
                        {clearFeishu ? "撤销清除" : "清除 Webhook"}
                      </button>
                    ) : null}
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    className="ops-form-input"
                    placeholder={
                      clearFeishu
                        ? "保存后将清空飞书 Webhook"
                        : feishuConfigured
                          ? "已保存 Webhook，留空保持不变"
                          : "https://open.feishu.cn/open-apis/bot/v2/hook/..."
                    }
                    value={feishuWebhook}
                    disabled={busy || clearFeishu}
                    onChange={(e) => setFeishuWebhook(e.target.value)}
                  />
                </div>

                <AppleSwitch
                  checked={feishuLogin}
                  disabled={busy}
                  onChange={setFeishuLogin}
                  label="掉线告警时附带远程登录指引"
                />

                {lastFeishu ? (
                  <p className="ops-field-hint" style={{ margin: 0 }}>
                    上次测试：{lastFeishu.ok ? "成功" : `失败（${lastFeishu.error ?? ""}）`}
                    {lastFeishu.ts ? ` · ${when(lastFeishu.ts)}` : ""}
                  </p>
                ) : null}

                <div className="sys-form-actions">
                  <Button size="sm" variant="primary" disabled={busy || demo} onClick={saveFeishu}>
                    保存飞书设置
                  </Button>
                  {!demo ? (
                    <Button size="sm" disabled={busy} onClick={() => void runFeishuTest()}>
                      发送测试消息
                    </Button>
                  ) : null}
                </div>
              </section>
            </>
          ) : null}

          {/* ── 5. 远程安全与日志 ───────────────────────────────────── */}
          {tab === "security" ? (
            <>
              <section className="ops-panel sys-card">
                <div className="ops-panel-head">
                  <div>
                    <h3>远程访问与口令</h3>
                    <p>仅在本机使用时可全部留空；如果要从手机或外网访问，请先设置网页访问口令。</p>
                  </div>
                  {coreForm ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => setAdvModal("security")}
                    >
                      <SlidersHorizontalIcon size={14} /> 高级网络与 Cloudflare Access
                    </Button>
                  ) : null}
                </div>

                {coreForm ? (
                  <form
                    className="sys-form"
                    onSubmit={(event) => void saveSecurityBasic(event)}
                  >
                    <div className="ops-grid-2">
                      <div className="ops-field">
                        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                          <span className="ops-field-label">网页访问口令（web.key）</span>
                          {hasWebKey ? (
                            <button
                              type="button"
                              className="ui-text-button"
                              style={{
                                fontSize: 11.5,
                                color: coreForm.clearWebKey ? "var(--crit)" : undefined,
                              }}
                              onClick={() =>
                                setCoreForm({
                                  ...coreForm,
                                  clearWebKey: !coreForm.clearWebKey,
                                  webKey: "",
                                })
                              }
                            >
                              {coreForm.clearWebKey ? "撤销清除" : "清除口令"}
                            </button>
                          ) : null}
                        </div>
                        <input
                          type="password"
                          autoComplete="off"
                          className="ops-form-input"
                          placeholder={
                            coreForm.clearWebKey
                              ? "保存后将清除已配置的口令"
                              : hasWebKey
                                ? "已设置，留空保持不变"
                                : "留空则仅允许本机访问"
                          }
                          value={coreForm.webKey}
                          disabled={busy || demo || coreForm.clearWebKey}
                          onChange={(e) =>
                            setCoreForm({ ...coreForm, webKey: e.target.value })
                          }
                        />
                      </div>

                      <div className="ops-field">
                        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                          <span className="ops-field-label">手机小组件只读口令</span>
                          {hasWidgetToken ? (
                            <button
                              type="button"
                              className="ui-text-button"
                              style={{
                                fontSize: 11.5,
                                color: coreForm.clearWidgetToken ? "var(--crit)" : undefined,
                              }}
                              onClick={() =>
                                setCoreForm({
                                  ...coreForm,
                                  clearWidgetToken: !coreForm.clearWidgetToken,
                                  widgetToken: "",
                                })
                              }
                            >
                              {coreForm.clearWidgetToken ? "撤销清除" : "清除 Token"}
                            </button>
                          ) : null}
                        </div>
                        <input
                          type="password"
                          autoComplete="off"
                          className="ops-form-input"
                          placeholder={
                            coreForm.clearWidgetToken
                              ? "保存后将清除小组件口令"
                              : hasWidgetToken
                                ? "已设置，留空保持不变"
                                : "设置后可在「手机小组件」复制脚本"
                          }
                          value={coreForm.widgetToken}
                          disabled={busy || demo || coreForm.clearWidgetToken}
                          onChange={(e) =>
                            setCoreForm({ ...coreForm, widgetToken: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    <div className="sys-form-actions">
                      <Button type="submit" size="sm" variant="primary" disabled={busy || demo}>
                        {busy ? "保存中…" : "保存口令设置"}
                      </Button>
                      <span className="ops-field-hint">
                        当前监听：<code>{coreForm.webHost}</code>
                        {coreForm.tunnelUrl ? ` · 隧道 ${coreForm.tunnelUrl}` : ""}
                      </span>
                    </div>
                  </form>
                ) : null}
              </section>

              <section className="ops-panel sys-inline-banner">
                <div className="row" style={{ gap: 12 }}>
                  <ListChecksIcon size={22} weight="duotone" color="var(--accent)" />
                  <div>
                    <strong style={{ fontSize: 14 }}>自动调度规则在「任务与调度」统一管理</strong>
                    <div className="ops-field-hint">
                      情报定时采集、复盘定时与发布守护进程巡检时间可前往同一页面调整。
                    </div>
                  </div>
                </div>
                <Button size="sm" onClick={() => onNavigate("tasks")}>
                  前往任务与调度 <ArrowRightIcon size={14} />
                </Button>
              </section>

              <section className="ops-panel sys-card">
                <div className="ops-panel-head">
                  <h3>最近系统动态</h3>
                  <span className="ops-panel-note">最新 {data.feed.length} 条记录</span>
                </div>
                {data.feed.length ? (
                  <div className="ops-feed-list">
                    {data.feed.map((feed, index) => (
                      <div className="ops-feed-row" key={index}>
                        <span className="tm">{when(feed.ts).split(" ")[1] || when(feed.ts)}</span>
                        <span title={feed.nick || "平台"}>
                          {feed.nick || "系统 / 平台"}
                        </span>
                        <span>{feed.platform || "–"}</span>
                        <span title={`${feed.action} ${feed.result}`}>
                          {feed.action}
                          {feed.result ? ` · ${feed.result}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="ops-inline-empty" style={{ minHeight: 80 }}>
                    还没有动态记录。
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>

      {/* 弹窗们：发布助手友好向导 + 3 个高级参数弹窗 */}
      {guideOpen ? (
        <PluginGuideModal
          plugin={plugin}
          demo={demo}
          onClose={() => setGuideOpen(false)}
          onResolved={async (msg) => {
            await load();
            setNotice(msg);
          }}
        />
      ) : null}

      {advModal === "publish" && coreForm ? (
        <AdvancedPublishModal
          form={coreForm}
          busy={busy}
          onClose={() => setAdvModal(null)}
          onSave={saveSettings}
        />
      ) : null}

      {advModal === "browser" && coreForm ? (
        <AdvancedBrowserModal
          form={coreForm}
          busy={busy}
          demo={demo}
          onClose={() => setAdvModal(null)}
          onSave={saveSettings}
        />
      ) : null}

      {advModal === "security" && coreForm ? (
        <AdvancedSecurityModal
          form={coreForm}
          busy={busy}
          demo={demo}
          onClose={() => setAdvModal(null)}
          onSave={saveSettings}
        />
      ) : null}
    </div>
  );
}
