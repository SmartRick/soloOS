import { useMemo, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowsClockwiseIcon,
  ChartLineUpIcon,
  ChatCircleDotsIcon,
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  GlobeIcon,
  ListChecksIcon,
  PaperPlaneTiltIcon,
  PlusIcon,
  PuzzlePieceIcon,
  SparkleIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { toWorkspacePlatform } from "@maitian/shared";
import { api, type Health, type LegacyPublishBoard } from "../api";
import type { Page } from "../navigation";
import { usePersona } from "../state/persona";
import { LegacyLogo } from "./LegacyLogo";
import { PathPickerInput } from "./PathPickerInput";
import { PluginGuideModal } from "./PluginGuide";
import { updateOptionalBatches } from "./PublishCoreSettingsPanel";
import { StatusChip } from "./PublishUi";
import { Button } from "./ui";

type Intent = "monitor" | "publish";

interface PlatformMeta {
  id: string;
  name: string;
  group: "domestic" | "optional" | "global";
  works?: boolean;
  fans?: boolean;
  optional?: boolean;
}

const ALL_PLATFORMS: PlatformMeta[] = [
  { id: "bilibili", name: "B站", group: "domestic", works: true, fans: true },
  { id: "douyin", name: "抖音", group: "domestic", works: true, fans: true },
  { id: "xhs", name: "小红书", group: "domestic", works: true, fans: true },
  { id: "channels", name: "视频号", group: "domestic", fans: true },
  { id: "kuaishou", name: "快手", group: "optional", fans: true, optional: true },
  { id: "zhihu", name: "知乎视频", group: "optional", fans: true, optional: true },
  { id: "wechat", name: "公众号", group: "optional", optional: true },
  { id: "youtube", name: "YouTube", group: "global", fans: true },
  { id: "x", name: "X", group: "global", fans: true },
  { id: "instagram", name: "Instagram", group: "global", fans: true },
  { id: "threads", name: "Threads", group: "global", fans: true },
];

export function OnboardingWizard({
  data,
  appHealth,
  onNavigate,
  onCreatePublish,
  onReload,
  onNotify,
  onError,
}: {
  data: LegacyPublishBoard;
  appHealth: Health | null;
  onNavigate: (page: Page) => void;
  onCreatePublish: () => void;
  onReload: () => Promise<void>;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { current: currentPersona } = usePersona();
  const savedOb = data.health.onboarding;
  const demo = Boolean(appHealth?.demo);

  const [intent, setIntent] = useState<Intent>(savedOb?.intent ?? "monitor");
  const [selected, setSelected] = useState<string[]>(() => {
    if (savedOb?.platforms?.length) return savedOb.platforms;
    const logged = data.health.platforms
      .filter((p) => !p.disabled && p.state === "ok")
      .map((p) => p.id);
    if (logged.length) return logged;
    return ["bilibili", "douyin", "xhs"];
  });
  const [step, setStep] = useState<number>(() => {
    if (savedOb?.platforms?.length) return 3;
    if (savedOb?.intent) return 2;
    return 1;
  });
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [bindToPersona, setBindToPersona] = useState(true);
  const [showMorePlatforms, setShowMorePlatforms] = useState(() =>
    selected.some((id) =>
      ALL_PLATFORMS.some((p) => p.id === id && p.group !== "domestic"),
    ),
  );
  const [rootDraft, setRootDraft] = useState(data.health.rootPath || "./data/videos");
  const [busy, setBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const statusById = useMemo(
    () => new Map(data.health.platforms.map((p) => [p.id, p])),
    [data.health.platforms],
  );

  const selectedMeta = useMemo(
    () => ALL_PLATFORMS.filter((p) => selected.includes(p.id)),
    [selected],
  );
  const loggedInSelected = selected.filter(
    (id) => statusById.get(id)?.state === "ok",
  ).length;
  const hasWorksCapable = selectedMeta.some((p) => p.works);
  const plugin = data.health.plugin;

  const stepsDef =
    intent === "publish"
      ? [
          { num: 1, title: "使用意图" },
          { num: 2, title: "选择平台与账号" },
          { num: 3, title: "登录并同步" },
          { num: 4, title: "发布准备" },
        ]
      : [
          { num: 1, title: "使用意图" },
          { num: 2, title: "选择平台与账号" },
          { num: 3, title: "登录并同步数据" },
        ];

  const togglePlatform = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const confirmIntent = async (nextIntent: Intent) => {
    setIntent(nextIntent);
    setStep(2);
    if (demo) return;
    try {
      await api.updatePublishSettings({
        onboarding: { intent: nextIntent, platforms: selected },
      });
    } catch {
      // Soft fail; will save again at step 2
    }
  };

  const savePlatformsAndContinue = async () => {
    if (!selected.length) {
      onError("请至少勾选 1 个要运营或监控的平台。");
      return;
    }
    if (demo) {
      setStep(3);
      return;
    }
    setBusy(true);
    try {
      const settingsRes = await api.publishSettings();
      const rawBatches = Array.isArray(settingsRes.settings.batches)
        ? (settingsRes.settings.batches as string[][])
        : [];
      const nextBatches = updateOptionalBatches(rawBatches, {
        kuaishou: selected.includes("kuaishou"),
        zhihu: selected.includes("zhihu"),
        wechat: selected.includes("wechat"),
      });
      const disabled = ALL_PLATFORMS.map((p) => p.id).filter(
        (id) => !selected.includes(id),
      );
      await api.updatePublishSettings({
        batches: nextBatches,
        disabled,
        onboarding: {
          intent,
          platforms: selected,
          completed: false,
        },
      });
      if (bindToPersona && currentPersona) {
        const existing = await api.accounts(currentPersona.id).catch(() => ({
          items: [],
        }));
        const existingPlats = new Set(existing.items.map((a) => a.platform));
        for (const pid of selected) {
          const wsPlat = toWorkspacePlatform(pid);
          if (!wsPlat || existingPlats.has(wsPlat)) continue;
          const meta = ALL_PLATFORMS.find((p) => p.id === pid);
          const customName = accountNames[pid]?.trim();
          await api
            .addAccount(currentPersona.id, {
              platform: wsPlat,
              displayName:
                customName || `${currentPersona.name} · ${meta?.name ?? pid}`,
              uid: "",
              enabled: true,
            })
            .catch(() => {});
        }
      }
      await onReload();
      onNotify(`已为当前画像启用 ${selected.length} 个平台，接下来登录它们即可。`);
      setStep(3);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const enableBuiltinPlugin = async () => {
    setBusy(true);
    try {
      const res = await api.publishUseBuiltinPlugin();
      await onReload();
      onNotify(
        `已一键启用内置发布助手${res.builtin.version ? ` v${res.builtin.version}` : ""}。`,
      );
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openLogin = async (platforms: string[]) => {
    if (!platforms.length) return;
    setBusy(true);
    try {
      await api.publishLogin(platforms);
      onNotify("已在专用 Chrome 打开所选平台的登录页，请在本机扫码登录。");
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const checkSelected = async (platforms: string[]) => {
    if (!platforms.length) return;
    setBusy(true);
    onNotify("正在检查所选平台登录态…");
    try {
      const res = await api.publishDoctor(platforms);
      await onReload();
      const entries = Object.entries(res);
      const ok = entries.filter(([, v]) => v.ok).length;
      onNotify(`检查完成：${ok}/${entries.length} 个平台已登录。`);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const syncInitialData = async () => {
    setBusy(true);
    onNotify("正在同步所选账号的粉丝与历史作品数据…");
    try {
      const msgs: string[] = [];
      const fansRes = await api
        .publishCollectFollowers(selected)
        .catch(() => null);
      if (fansRes) msgs.push("粉丝数据已采集");
      if (hasWorksCapable) {
        const skipWorks = ["bilibili", "douyin", "xhs"].filter(
          (id) => !selected.includes(id),
        );
        const works = await api.publishCollectAccountTraffic(skipWorks);
        const ok = works.filter((w) => !w.error);
        const total = ok.reduce((sum, w) => sum + (w.count ?? 0), 0);
        const fail = works.filter((w) => w.error);
        msgs.push(`历史作品同步 ${total} 条`);
        if (fail.length) {
          msgs.push(`未登录/跳过：${fail.map((f) => f.id).join("、")}`);
        }
      }
      await api
        .updatePublishSettings({
          onboarding: { intent, platforms: selected, completed: true },
        })
        .catch(() => {});
      await onReload();
      onNotify(
        msgs.length
          ? `首次同步完成：${msgs.join(" · ")}。`
          : "已完成同步，可前往「流量与粉丝」或「AI 助手」查看。",
      );
      if (intent === "publish") setStep(4);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveRootDir = async () => {
    setBusy(true);
    try {
      await api.updatePublishSettings({
        rootPath: rootDraft.trim() || "./data/videos",
        onboarding: { intent, platforms: selected, completed: true },
      });
      await onReload();
      onNotify("视频工程根目录已保存。");
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const visiblePlatforms = showMorePlatforms
    ? ALL_PLATFORMS
    : ALL_PLATFORMS.filter((p) => p.group === "domestic");

  return (
    <div className="ops-board-empty ob-wrap">
      <div className="ops-board-empty-main">
        <section className="ops-panel ops-onboard-hero ob-hero">
          <div className="ob-top">
            <div>
              <span className="ops-eyebrow">
                {currentPersona ? `当前画像 · ${currentPersona.name}` : "麦田新手向导"}
              </span>
              <h2>
                {step === 1
                  ? "你主要想用麦田做什么？"
                  : step === 2
                    ? "这个画像要做哪些平台的账号？"
                    : step === 3
                      ? "登录已选平台并同步一次数据"
                      : "发布目录已就绪，开始第一期发布"}
              </h2>
            </div>

            <nav className="ob-stepper" aria-label="新手引导步骤">
              {stepsDef.map((item) => {
                const isDone = item.num < step;
                const isNow = item.num === step;
                return (
                  <button
                    key={item.num}
                    type="button"
                    className={`ob-step-pill${isNow ? " is-now" : ""}${isDone ? " is-done" : ""}`}
                    onClick={() => setStep(item.num)}
                  >
                    <span>
                      {isDone ? <CheckIcon size={11} weight="bold" /> : item.num}
                    </span>
                    <b>{item.title}</b>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* ── Step 1: 意图分流 ─────────────────────────────────────── */}
          {step === 1 ? (
            <div className="ob-stage">
              <p className="ops-onboard-lead">
                先选一种使用方式，我们只展示你真正需要的配置步骤（之后随时可以切换）。
              </p>
              <div className="ob-intent-grid">
                <button
                  type="button"
                  className={`ob-intent-card${intent === "monitor" ? " is-selected" : ""}`}
                  onClick={() => void confirmIntent("monitor")}
                >
                  <div className="ob-intent-icon">
                    <ChartLineUpIcon size={24} weight="duotone" />
                  </div>
                  <div className="ob-intent-badge">3 步 · 轻量上手</div>
                  <h3>数据监控 · 找对标 · 灵感复盘</h3>
                  <p>
                    同步我的历史作品与粉丝趋势，追踪对标账号与热点灵感，让 AI 结合历史表现给选题和改稿建议。
                  </p>
                  <ul className="ob-intent-list">
                    <li>只需勾选并登录你的平台账号</li>
                    <li>拉取一次历史数据即可用 AI 复盘</li>
                    <li>
                      <b>无需</b>配置视频发布目录与上传批次
                    </li>
                  </ul>
                  <span className="ob-intent-cta">
                    选择此模式 <ArrowRightIcon size={14} />
                  </span>
                </button>

                <button
                  type="button"
                  className={`ob-intent-card${intent === "publish" ? " is-selected" : ""}`}
                  onClick={() => void confirmIntent("publish")}
                >
                  <div className="ob-intent-icon is-pub">
                    <PaperPlaneTiltIcon size={24} weight="duotone" />
                  </div>
                  <div className="ob-intent-badge">4 步 · 完整闭环</div>
                  <h3>全流程运营 + 多平台自动填表发布</h3>
                  <p>
                    包含全部监控与 AI 复盘能力，并支持视频工程打包、日历排期与专用 Chrome 一键填表发布。
                  </p>
                  <ul className="ob-intent-list">
                    <li>默认内置工程目录 <code>./data/videos</code></li>
                    <li>自动填写标题、正文、标签、封面与定时</li>
                    <li>
                      <b>国内平台永远只填不发</b>，由你人工确认
                    </li>
                  </ul>
                  <span className="ob-intent-cta">
                    选择此模式 <ArrowRightIcon size={14} />
                  </span>
                </button>
              </div>
            </div>
          ) : null}

          {/* ── Step 2: 自选平台与账号 ───────────────────────────────── */}
          {step === 2 ? (
            <div className="ob-stage">
              <p className="ops-onboard-lead">
                只勾选当前画像实际要做的平台，下一步就只登录这几个账号，不会一次甩给你 8 个平台。
              </p>

              <div className="ob-plat-grid">
                {visiblePlatforms.map((plat) => {
                  const checked = selected.includes(plat.id);
                  return (
                    <div
                      key={plat.id}
                      className={`ob-plat-card${checked ? " is-checked" : ""}`}
                      onClick={() => togglePlatform(plat.id)}
                      role="checkbox"
                      aria-checked={checked}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === " " || e.key === "Enter") {
                          e.preventDefault();
                          togglePlatform(plat.id);
                        }
                      }}
                    >
                      <div className="ob-plat-card-top">
                        <LegacyLogo platform={plat.id} size={24} />
                        <strong>{plat.name}</strong>
                        <span className="ob-plat-check" aria-hidden="true">
                          {checked ? <CheckIcon size={12} weight="bold" /> : null}
                        </span>
                      </div>
                      <div className="ob-plat-caps">
                        {plat.works ? (
                          <span className="sys-cap-tag is-accent">历史作品</span>
                        ) : null}
                        {plat.fans ? <span className="sys-cap-tag">粉丝</span> : null}
                        {intent === "publish" ? (
                          <span className="sys-cap-tag">自动填表</span>
                        ) : null}
                      </div>
                      {checked && bindToPersona ? (
                        <input
                          className="ob-plat-nick"
                          placeholder="账号昵称备注（可选）"
                          value={accountNames[plat.id] ?? ""}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setAccountNames((prev) => ({
                              ...prev,
                              [plat.id]: e.target.value,
                            }))
                          }
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="ob-plat-bar">
                <button
                  type="button"
                  className="ui-text-button"
                  style={{ fontSize: 12 }}
                  onClick={() => setShowMorePlatforms((v) => !v)}
                >
                  {showMorePlatforms
                    ? "收起扩展与海外平台 ▴"
                    : "展开更多平台（快手、知乎、公众号、YouTube、X、Instagram、Threads）▾"}
                </button>
                {currentPersona ? (
                  <label className="ob-bind-check">
                    <input
                      type="checkbox"
                      checked={bindToPersona}
                      onChange={(e) => setBindToPersona(e.target.checked)}
                    />
                    同时登记到画像「{currentPersona.name}」的自有账号
                  </label>
                ) : null}
              </div>

              <div className="ob-actions">
                <Button size="sm" variant="ghost" onClick={() => setStep(1)}>
                  <ArrowLeftIcon size={13} /> 上一步
                </Button>
                <span className="ops-field-hint" style={{ marginRight: "auto" }}>
                  已选 <b>{selected.length}</b> 个平台
                </span>
                <Button
                  variant="primary"
                  disabled={busy || !selected.length}
                  onClick={() => void savePlatformsAndContinue()}
                >
                  {busy ? "保存中…" : `确认这 ${selected.length} 个平台，去登录`}
                  <ArrowRightIcon size={14} />
                </Button>
              </div>
            </div>
          ) : null}

          {/* ── Step 3: 仅登录已勾选平台 + 同步数据 ─────────────────── */}
          {step === 3 ? (
            <div className="ob-stage">
              {!plugin?.installed ? (
                <div className="ob-plugin-inline">
                  <PuzzlePieceIcon size={18} weight="duotone" color="var(--accent)" />
                  <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                    <strong>先启用「麦田发布助手」（1 秒完成）</strong>
                    <small>
                      用于在专用 Chrome 检查登录态、同步粉丝与历史作品（国内平台只填不发）。
                    </small>
                  </div>
                  {plugin?.builtinDir && !demo ? (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() => void enableBuiltinPlugin()}
                    >
                      一键启用内置助手
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setGuideOpen(true)}>
                      查看启用向导
                    </Button>
                  )}
                </div>
              ) : null}

              <div className="ob-login-head">
                <span className="ops-field-hint">
                  已登录 <b>{loggedInSelected}</b> / {selectedMeta.length} 个所选平台
                </span>
                {!demo ? (
                  <div className="row wrap" style={{ gap: 6 }}>
                    <Button
                      size="sm"
                      disabled={busy || !selected.length}
                      onClick={() => void openLogin(selected)}
                    >
                      批量打开登录页
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy || !selected.length}
                      onClick={() => void checkSelected(selected)}
                    >
                      <ArrowsClockwiseIcon size={13} /> 检查登录态
                    </Button>
                  </div>
                ) : null}
              </div>

              <div className="ob-login-list">
                {selectedMeta.map((plat) => {
                  const st = statusById.get(plat.id);
                  const chipState =
                    st?.state === "ok"
                      ? "published"
                      : st?.state === "out"
                        ? "not_logged_in"
                        : "idle";
                  const chipLabel =
                    st?.state === "ok"
                      ? "已登录"
                      : st?.state === "out"
                        ? "未登录"
                        : "待登录";
                  return (
                    <div className="ob-login-row" key={plat.id}>
                      <LegacyLogo platform={plat.id} size={22} />
                      <div className="ob-login-name">
                        <strong>{plat.name}</strong>
                        <small>
                          {plat.works
                            ? "支持同步历史作品与粉丝"
                            : plat.fans
                              ? "支持同步粉丝趋势"
                              : "支持自动填表"}
                        </small>
                      </div>
                      <StatusChip state={chipState} label={chipLabel} />
                      {!demo ? (
                        <>
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => void openLogin([plat.id])}
                          >
                            {st?.state === "ok" ? "打开后台" : "去登录"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void checkSelected([plat.id])}
                          >
                            检查
                          </Button>
                        </>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="ob-actions">
                <Button size="sm" variant="ghost" onClick={() => setStep(2)}>
                  <ArrowLeftIcon size={13} /> 调整平台
                </Button>
                <div className="row wrap" style={{ gap: 8, marginLeft: "auto" }}>
                  {!demo ? (
                    <Button
                      variant="primary"
                      disabled={busy || !selected.length}
                      onClick={() => void syncInitialData()}
                    >
                      <ArrowsClockwiseIcon size={14} />
                      拉取并同步账号数据
                    </Button>
                  ) : null}
                  {intent === "publish" ? (
                    <Button onClick={() => setStep(4)}>
                      下一步：发布准备 <ArrowRightIcon size={13} />
                    </Button>
                  ) : (
                    <Button onClick={() => onNavigate("agent")}>
                      先和 AI 聊聊 <ArrowRightIcon size={13} />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {/* ── Step 4: 仅「发布」意图展示 ───────────────────────────── */}
          {step === 4 && intent === "publish" ? (
            <div className="ob-stage">
              <p className="ops-onboard-lead">
                视频工程目录已默认配置在软件目录内（<code>./data/videos</code>），开箱即可使用；如果你有 NAS 或其他磁盘目录，可在此更改。
              </p>
              <div className="ob-dir-box">
                <span className="ops-field-label">视频工程根目录</span>
                <div className="row wrap" style={{ gap: 8 }}>
                  <div style={{ flex: "1 1 260px" }}>
                    <PathPickerInput
                      mode="directory"
                      title="选择视频工程根目录"
                      value={rootDraft}
                      demo={demo}
                      disabled={busy}
                      placeholder="./data/videos"
                      onChange={setRootDraft}
                    />
                  </div>
                  {!demo ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void saveRootDir()}
                    >
                      保存目录
                    </Button>
                  ) : null}
                </div>
                {data.health.resolvedRootPath ? (
                  <span className="ops-field-hint">
                    当前实际路径：<code>{data.health.resolvedRootPath}</code>
                  </span>
                ) : null}
              </div>

              <div className="ob-actions">
                <Button size="sm" variant="ghost" onClick={() => setStep(3)}>
                  <ArrowLeftIcon size={13} /> 上一步
                </Button>
                <div className="row wrap" style={{ gap: 8, marginLeft: "auto" }}>
                  <Button onClick={() => onNavigate("library")}>
                    去内容库写稿
                  </Button>
                  <Button variant="primary" onClick={onCreatePublish}>
                    <PlusIcon size={14} weight="bold" /> 新建第一期发布
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        {/* 右侧精简状态栏（根据意图动态展示！） */}
        <div className="ops-onboard-side">
          <section className="ops-panel">
            <div className="ops-panel-head">
              <h3>{intent === "publish" ? "发布环境就绪度" : "监控环境就绪度"}</h3>
              <button
                type="button"
                className="ui-text-button"
                onClick={() => onNavigate("system")}
              >
                详细设置 <ArrowRightIcon size={13} />
              </button>
            </div>
            <div className="ops-env-list">
              <div className="ops-env-row">
                <span>
                  <UsersThreeIcon size={16} /> 已选平台登录
                </span>
                <StatusChip
                  state={loggedInSelected > 0 ? "ok" : "idle"}
                  label={`${loggedInSelected}/${selected.length} 已登录`}
                />
              </div>
              <div className="ops-env-row">
                <span>
                  <PuzzlePieceIcon size={16} /> 麦田发布助手
                </span>
                <StatusChip
                  state={plugin?.installed ? "ok" : "awaiting_user"}
                  label={
                    plugin?.installed
                      ? `${plugin.source === "local" ? "内置" : "商店"}${plugin.version ? ` v${plugin.version}` : ""}`
                      : "待启用"
                  }
                />
              </div>
              {intent === "publish" ? (
                <div className="ops-env-row">
                  <span>
                    <FolderOpenIcon size={16} /> 工程根目录
                  </span>
                  <StatusChip
                    state={data.health.nas ? "ok" : "awaiting_user"}
                    label={data.health.nas ? "已就绪" : "待确认"}
                  />
                </div>
              ) : null}
              <div className="ops-env-row">
                <span>
                  <GlobeIcon size={16} /> 专用 Chrome
                </span>
                <StatusChip
                  state={data.health.chrome ? "ok" : "idle"}
                  label={data.health.chrome ? "运行中" : "按需拉起"}
                />
              </div>
              <div className="ops-env-row">
                <span>
                  <DatabaseIcon size={16} /> DataXAPI 情报源
                </span>
                <StatusChip
                  state={appHealth?.dataxConfigured ? "ok" : "idle"}
                  label={appHealth?.dataxConfigured ? "已配置" : "可选"}
                />
              </div>
              <div className="ops-env-row">
                <span>
                  <SparkleIcon size={16} /> AI 创作模型
                </span>
                <StatusChip
                  state={appHealth?.agentConfigured ? "ok" : "idle"}
                  label={appHealth?.agentConfigured ? "已配置" : "待配置"}
                />
              </div>
            </div>
          </section>

          <section className="ops-panel">
            <div className="ops-panel-head">
              <h3>快捷入口</h3>
              <span className="ops-panel-note">
                {intent === "publish" ? "发布与运营" : "监控与复盘"}
              </span>
            </div>
            <div className="ops-quick-grid">
              <button
                type="button"
                className="ops-quick-tile"
                onClick={() => onNavigate("agent")}
              >
                <ChatCircleDotsIcon size={20} weight="duotone" />
                <strong>AI 助手</strong>
                <small>聊着建画像、拆链接</small>
              </button>
              <button
                type="button"
                className="ops-quick-tile"
                onClick={() => onNavigate("benchmarks")}
              >
                <UsersThreeIcon size={20} weight="duotone" />
                <strong>对标账号</strong>
                <small>追踪同行爆款基线</small>
              </button>
              <button
                type="button"
                className="ops-quick-tile"
                onClick={() =>
                  onNavigate(intent === "publish" ? "calendar" : "traffic")
                }
              >
                <ChartLineUpIcon size={20} weight="duotone" />
                <strong>{intent === "publish" ? "发布日历" : "流量与粉丝"}</strong>
                <small>
                  {intent === "publish" ? "排期与空档视图" : "查看历史账号作品"}
                </small>
              </button>
              <button
                type="button"
                className="ops-quick-tile"
                onClick={() =>
                  onNavigate(intent === "publish" ? "tasks" : "intel")
                }
              >
                <ListChecksIcon size={20} weight="duotone" />
                <strong>{intent === "publish" ? "任务与调度" : "每日情报"}</strong>
                <small>
                  {intent === "publish" ? "自动巡检与定时" : "发现低粉爆款灵感"}
                </small>
              </button>
            </div>
          </section>
        </div>
      </div>

      {guideOpen ? (
        <PluginGuideModal
          plugin={plugin}
          demo={demo}
          onClose={() => setGuideOpen(false)}
          onResolved={async (msg) => {
            await onReload();
            onNotify(msg);
          }}
        />
      ) : null}
    </div>
  );
}
