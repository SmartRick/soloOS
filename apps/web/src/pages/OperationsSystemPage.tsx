import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type LegacyPublishSystem } from "../api";
import { LegacyShadow } from "../components/LegacyShadow";
import { LegacyLogo } from "../components/LegacyLogo";
import { fmt, when } from "../components/publish-format";

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <>
      <div className="sec">
        <h2>{title}</h2>
        <span className="note">{note ?? ""}</span>
      </div>
      {children}
    </>
  );
}

function Tile({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="panel tile">
      <div className="lab">{label}</div>
      <div className="val">{value}</div>
      <div className="dl">{note}</div>
    </div>
  );
}

function loginLight(
  platforms: LegacyPublishSystem["health"]["platforms"],
): [string, string] {
  const active = platforms.filter((platform) => !platform.disabled);
  const bad = active.filter(
    (platform) => platform.state && platform.state !== "ok",
  ).length;
  const none =
    !active.length || active.every((platform) => !platform.state);
  if (bad) return ["bad", `平台登录 ${bad} 家掉线`];
  if (none) return ["warn", "平台登录 还没检"];
  return ["ok", "平台登录 正常"];
}

function platformSummary(
  health: LegacyPublishSystem["health"],
): string {
  return loginLight(health.platforms)[1].replace(/^平台登录 /, "");
}

function PlatformRow({
  platform,
  onToggle,
  onDoctor,
  onLogin,
}: {
  platform: LegacyPublishSystem["health"]["platforms"][number];
  onToggle: (platform: string, enabled: boolean) => void;
  onDoctor: (platform: string) => void;
  onLogin: (platform: string) => void;
}) {
  const [style, icon, state] = platform.disabled
    ? ["off", "–", "已停用"]
    : platform.state === "ok"
      ? ["published", "✓", "已登录"]
      : platform.state === "out"
        ? ["not_logged_in", "✕", "未登录"]
        : ["idle", "?", "未检查"];
  const note = platform.disabled
    ? "停用期间暂停体检和账号数据采集"
    : platform.reason ||
      (platform.day ? `上次检查 ${platform.day}` : "还没检查过");
  const login = platform.state === "ok" ? "打开后台" : "去登录";
  const toggle = platform.disabled ? "启用" : "停用";
  const canAct = !platform.id.includes("@");
  return (
    <div
      className={`prow pl-row${platform.disabled ? " off" : ""}`}
    >
      <LegacyLogo platform={platform.id} />
      <span className="pl-name">
        {platform.name}
        <small className="pl-sub">{note}</small>
      </span>
      <span className={`st-chip ${style}`}>
        <i>{icon}</i>
        {state}
      </span>
      {platform.disabled || !canAct ? null : (
        <>
          <button
            type="button"
            className="btn"
            onClick={() => onDoctor(platform.id)}
          >
            检查
          </button>
          <button
            type="button"
            className="btn pl-login"
            onClick={() => onLogin(platform.id)}
          >
            {login}
          </button>
        </>
      )}
      {canAct ? (
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (!platform.disabled && !window.confirm(`停用${platform.name}？`))
              return;
            onToggle(platform.id, platform.disabled);
          }}
        >
          {toggle}
        </button>
      ) : null}
    </div>
  );
}

export function OperationsSystemPage() {
  const [data, setData] = useState<LegacyPublishSystem | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accounts, setAccounts] = useState<
    LegacyPublishSystem["bilibiliAccounts"]
  >([]);
  const [feishuWebhook, setFeishuWebhook] = useState("");
  const [feishuLogin, setFeishuLogin] = useState(false);
  const [siteOn, setSiteOn] = useState(false);
  const [siteFields, setSiteFields] = useState({
    name: "",
    base: "",
    adminPath: "/admin",
    coursesApi: "/api/courses?admin=1",
    dashboardApi: "/api/admin/dashboard",
    coursePath: "/series/{seriesId}?courseId={id}",
    logo: "",
  });

  const load = useCallback(async () => {
    setError("");
    try {
      const value = await api.publishLegacySystem();
      setData(value);
      setAccounts(value.bilibiliAccounts);
      setFeishuWebhook("");
      setFeishuLogin(value.integrations.feishu.login);
      setSiteOn(value.integrations.site.enabled);
      setSiteFields({
        name: value.integrations.site.name,
        base: value.integrations.site.base,
        adminPath: value.integrations.site.adminPath,
        coursesApi: value.integrations.site.coursesApi,
        dashboardApi: value.integrations.site.dashboardApi,
        coursePath: value.integrations.site.coursePath,
        logo: value.integrations.site.logo,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const today = new Date().toLocaleDateString("zh-CN", {
    timeZone: "Asia/Shanghai",
  });
  const health = data?.health;
  const lastCheck = useMemo(() => {
    if (!health) return "";
    return health.platforms
      .filter((platform) => !platform.disabled && platform.day)
      .map((platform) => platform.day)
      .sort((a, b) =>
        a.localeCompare(b, "zh-CN", { numeric: true }),
      )
      .at(-1);
  }, [health]);

  const save = async (patch: Record<string, unknown>, message: string) => {
    setNotice("");
    setError("");
    try {
      await api.updatePublishSettings(patch);
      await load();
      setNotice(message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const togglePlatform = (platform: string, enabled: boolean) => {
    if (!data) return;
    const disabled = new Set(
      data.health.platforms
        .filter((row) => row.disabled)
        .map((row) => row.id),
    );
    if (enabled) disabled.delete(platform);
    else disabled.add(platform);
    void save({ disabled: [...disabled].sort() }, `${platform} 已更新`);
  };

  const saveAccounts = () => {
    const rows = accounts.map((account, index) => ({
      ...account,
      id: account.id || `acct_${Date.now().toString(36)}_${index}`,
      name: account.name.trim(),
    }));
    void save({ bilibiliAccounts: rows }, "B站账号已保存");
  };

  const saveFeishu = () => {
    const patch: Record<string, unknown> = {
      web: { login: feishuLogin },
    };
    if (feishuWebhook.trim()) patch.feishuWebhook = feishuWebhook.trim();
    void save(patch, "飞书设置已保存");
  };

  const saveSite = () => {
    void save(
      {
        site: {
          ...(data?.integrations.site ?? {}),
          enabled: siteOn,
          name: siteFields.name,
          base: siteFields.base,
          adminPath: siteFields.adminPath,
          coursesApi: siteFields.coursesApi,
          dashboardApi: siteFields.dashboardApi,
          coursePath: siteFields.coursePath,
          logo: siteFields.logo,
        },
      },
      "站点设置已保存",
    );
  };

  const alertAction = (message: string) => {
    setNotice(message);
    window.alert(message);
  };

  const runDoctor = async (platforms?: string[]) => {
    setError("");
    setNotice("正在检查平台登录…");
    try {
      const result = await api.publishDoctor(platforms);
      await load();
      const entries = Object.entries(result);
      setNotice(
        entries.length
          ? entries
              .map(
                ([platform, value]) =>
                  `${platform}：${value.ok ? "已登录" : value.reason || "未登录"}`,
              )
              .join("\n")
          : "没有可检查的平台。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runLogin = async (platforms?: string[]) => {
    setError("");
    setNotice("正在打开登录页…");
    try {
      await api.publishLogin(platforms);
      setNotice("登录页已打开，请在这台电脑上扫码。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runSync = async (episodeId: string) => {
    setError("");
    setNotice("正在取链接和对状态…");
    try {
      const result = await api.publishSyncEpisode(episodeId);
      await load();
      setNotice(
        result.changed
          ? `已更新链接和状态。\n${result.table}`
          : "链接和状态没有变化。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runMetrics = async (episodeId: string) => {
    setError("");
    setNotice("正在采集这一期的流量…");
    try {
      const result = await api.publishCollectEpisodeMetrics(episodeId);
      await load();
      setNotice(
        result.collected
          ? `已采 ${result.collected} 个平台，播放 ${result.total}。\n${result.lines.join("\n")}`
          : "没有已发布且可采集的平台。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runFeishuTest = async () => {
    setError("");
    setNotice("正在测试飞书…");
    try {
      const result = await api.publishTestFeishu(
        feishuWebhook.trim() || undefined,
      );
      await load();
      setNotice(
        result.ok
          ? "飞书测试发送成功。"
          : `飞书测试失败：${result.error || "未知错误"}`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runSyncSite = async () => {
    setError("");
    setNotice("正在同步站点数据…");
    try {
      const result = await api.publishSyncSite();
      await load();
      setNotice(
        `已同步 ${result.days} 天、${result.channels} 个渠道、${result.campaigns} 个按期漏斗。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runSiteTest = async () => {
    setError("");
    setNotice("正在测试站点连接…");
    try {
      const result = await api.publishTestSite({
        base: siteFields.base,
        adminPath: siteFields.adminPath,
        dashboardApi: siteFields.dashboardApi,
      });
      await load();
      setNotice(
        result.ok
          ? result.summary
            ? `站点连接成功：近 7 天注册 ${result.summary.reg}，收入 ¥${result.summary.revenue}。`
            : "站点连接成功。"
          : `站点连接失败：${result.error || "未知错误"}`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runSalesSync = async () => {
    setError("");
    setNotice("正在同步小鹅通销售数据…");
    try {
      const result = await api.publishSyncSales();
      await load();
      setNotice(
        `已同步 ${result.days} 天历史、${result.orders} 个最近订单。${
          result.error ? `\n${result.error}` : ""
        }`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runFollowers = async () => {
    setError("");
    setNotice("正在采集粉丝…");
    try {
      const result = await api.publishCollectFollowers();
      await load();
      setNotice(
        Object.entries(result)
          .map(([platform, value]) =>
            typeof value === "object" && value
              ? `${platform}：${(value as { total?: number }).total ?? "–"}`
              : `${platform}：${String(value)}`,
          )
          .join("\n") || "没有可采集的平台。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  if (error && !data)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ height: "60vh" }}>
            出错了：{error}
          </div>
        </div>
      </LegacyShadow>
    );

  if (!data)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ height: "60vh" }}>
            加载中…
          </div>
        </div>
      </LegacyShadow>
    );

  const current = data.episodes[0];
  const feishu = data.integrations.feishu;
  const site = data.integrations.site;
  const feishuConfigured = Boolean(feishu.webhook);
  const feishuState = !feishuConfigured ? (
    <span className="istate idle">未配置</span>
  ) : !feishu.lastTest ? (
    <span className="istate idle">未测试</span>
  ) : (
    <span className={`istate ${feishu.lastTest.ok ? "ok" : "bad"}`}>
      {feishu.lastTest.ok ? "✓ 已连接" : `✗ ${feishu.lastTest.error || "测试失败"}`}
      {feishu.lastTest.ok && feishu.lastTest.ts
        ? ` · 上次测试 ${String(feishu.lastTest.ts).slice(11, 16)}`
        : ""}
    </span>
  );
  const siteState = !site.enabled ? (
    <span className="istate idle">未启用</span>
  ) : !site.lastTest ? (
    <span className="istate idle">
      未测试
      {site.summary
        ? ` · 近 7 天注册 ${fmt(site.summary.reg)} · 收入 ¥${fmt(site.summary.revenue)}`
        : ""}
    </span>
  ) : (
    <span className={`istate ${site.lastTest.ok ? "ok" : "bad"}`}>
      {site.lastTest.ok ? "✓ 已连接" : `✗ ${site.lastTest.error || "测试失败"}`}
      {site.lastTest.ok && site.lastTest.ts
        ? ` · 上次测试 ${String(site.lastTest.ts).slice(11, 16)}`
        : ""}
      {site.summary
        ? ` · 近 7 天注册 ${fmt(site.summary.reg)} · 收入 ¥${fmt(site.summary.revenue)}`
        : ""}
    </span>
  );

  return (
    <LegacyShadow>
      <div className="page">
        {notice ? (
          <div
            className="empty"
            style={{
              minHeight: 0,
              padding: "8px 0",
              whiteSpace: "pre-line",
            }}
          >
            {notice}
          </div>
        ) : null}
        {error ? <div className="error-box">{error}</div> : null}
        <div className="grid g4">
          <Tile
            label={health?.webOnly ? "网页服务" : "守护进程"}
            value="运行中"
            note={
              health?.webOnly
                ? "计划执行由独立守护进程负责"
                : "开机自启，崩溃自动拉起"
            }
          />
          <Tile
            label="NAS"
            value={health?.nas ? "已挂载" : "读不到"}
            note={health?.nas ? "工程目录可读" : "取链接和封面会失败"}
          />
          <Tile
            label="专用浏览器"
            value={health?.chrome ? "在线" : "没开"}
            note="各平台的登录都在这里"
          />
          <Tile
            label="平台登录"
            value={health ? platformSummary(health) : "–"}
            note={
              lastCheck
                ? `最近检查 ${lastCheck}${lastCheck === today ? "（今天）" : ""}`
                : "点击「检查」可查看账号登录状态"
            }
          />
        </div>

        <Section
          title="平台"
          note="登录、体检和常用操作；扫码要人在这台电脑前"
        />
        <div className="panel">
          <div className="btns" style={{ marginBottom: 4 }}>
            <button
              type="button"
              className="btn pri"
              onClick={() => void runDoctor()}
            >
              全部检查
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void runLogin()}
            >
              打开全部登录页
            </button>
            {current ? (
              <button
                type="button"
                className="btn"
                onClick={() => void runSync(current.id)}
              >
                取「{current.nick}」的链接
              </button>
            ) : null}
            <button
              type="button"
              className="btn"
              onClick={() =>
                current ? void runMetrics(current.id) : undefined
              }
            >
              采流量
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void runFollowers()}
            >
              采粉丝
            </button>
          </div>
          {data.health.platforms.map((platform) => (
            <PlatformRow
              key={platform.id}
              platform={platform}
              onToggle={togglePlatform}
              onDoctor={(id) => void runDoctor([id])}
              onLogin={(id) => void runLogin([id])}
            />
          ))}
        </div>

        <details className="panel settings-panel">
          <summary>B站账号设置</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              saveAccounts();
            }}
          >
            <div className="accounts">
              {accounts.map((account, index) => (
                <fieldset
                  className="account-row"
                  key={`${account.id}-${index}`}
                >
                  <legend className="sr-only">B站账号 {index + 1}</legend>
                  <input
                    className="account-name"
                    name="accountName"
                    aria-label={`账号名称 ${index + 1}`}
                    value={account.name}
                    maxLength={40}
                    required
                    onChange={(event) => {
                      const next = [...accounts];
                      next[index] = {
                        ...next[index]!,
                        name: event.target.value,
                      };
                      setAccounts(next);
                    }}
                  />
                  <span className="account-uid">
                    {account.uid ? `UID ${account.uid}` : "未绑定"}
                  </span>
                  <label className="account-enabled">
                    <input
                      type="checkbox"
                      checked={account.enabled !== false}
                      onChange={(event) => {
                        const next = [...accounts];
                        next[index] = {
                          ...next[index]!,
                          enabled: event.target.checked,
                        };
                        setAccounts(next);
                      }}
                    />
                    可采集账号数据
                  </label>
                  {account.id !== "default" ? (
                    <button
                      type="button"
                      className="btn"
                      aria-label={`移除账号 ${index + 1}`}
                      onClick={() =>
                        setAccounts(
                          accounts.filter((_, i) => i !== index),
                        )
                      }
                    >
                      移除
                    </button>
                  ) : null}
                </fieldset>
              ))}
            </div>
            <div className="settings-footer">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  setAccounts([
                    ...accounts,
                    { id: "", name: "", uid: "", enabled: true },
                  ])
                }
              >
                添加账号
              </button>
              <button type="submit" className="btn pri">
                保存
              </button>
              <span role="status" aria-live="polite" />
            </div>
          </form>
        </details>

        <Section title="集成" />
        <div className="sys-2col sys-itg">
          <div className="panel">
            <div className="ph">
              <h3>飞书</h3>
              <span className="note" role="status">
                {feishuState}
              </span>
            </div>
            <label className="lab" htmlFor="fs-webhook">
              群机器人 webhook
            </label>
            <input
              className="inp"
              id="fs-webhook"
              type="password"
              autoComplete="off"
              value={feishuWebhook}
              placeholder={
                feishuConfigured
                  ? "已配置，留空沿用原地址"
                  : "https://open.feishu.cn/open-apis/bot/v2/hook/…"
              }
              onChange={(event) => setFeishuWebhook(event.target.value)}
            />
            <div className="btns">
              <button
                type="button"
                className="btn pri"
                onClick={() => void runFeishuTest()}
              >
                测试发送
              </button>
              <button
                type="button"
                className="btn"
                aria-label="保存飞书设置"
                onClick={saveFeishu}
              >
                保存
              </button>
            </div>
            <label className="swrow">
              <input
                type="checkbox"
                className="switch"
                checked={feishuLogin}
                disabled={!feishuConfigured}
                onChange={(event) => setFeishuLogin(event.target.checked)}
              />
              <span>
                用飞书验证码登录{" "}
                <small>远程打开时推 6 位验证码，替代网页口令</small>
              </span>
            </label>
          </div>
          <div className="panel">
            <div className="ph">
              <h3>知识站</h3>
              <label className="swrow alone">
                <input
                  type="checkbox"
                  className="switch"
                  aria-label="启用知识站集成"
                  checked={siteOn}
                  onChange={(event) => setSiteOn(event.target.checked)}
                />
              </label>
            </div>
            <div id="site-body">
              {site.salesOnly ? (
                <>
                  <div className="site-off">
                    {site.shopName} ·{" "}
                    {site.enabled ? "已启用小鹅通销售同步" : "销售同步已暂停"}
                  </div>
                  {site.enabled ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void runSiteTest()}
                    >
                      测试连接
                    </button>
                  ) : null}
                </>
              ) : !siteOn ? (
                <div className="site-off">
                  未启用 · 打开后填写站点配置；停用期间转化页仍可看历史站点数据，只是不再同步。
                </div>
              ) : (
                <>
                  <div className="istate" role="status">
                    {siteState}
                  </div>
                  <label className="lab" htmlFor="site-name">
                    站名
                  </label>
                  <input
                    className="inp"
                    id="site-name"
                    value={siteFields.name}
                    onChange={(event) =>
                      setSiteFields({
                        ...siteFields,
                        name: event.target.value,
                      })
                    }
                  />
                  <label className="lab" htmlFor="site-base">
                    站点地址
                  </label>
                  <input
                    className="inp"
                    id="site-base"
                    value={siteFields.base}
                    onChange={(event) =>
                      setSiteFields({
                        ...siteFields,
                        base: event.target.value,
                      })
                    }
                  />
                  <details>
                    <summary>接口路径（默认值一般不用改）</summary>
                    <div className="grid2" style={{ marginTop: 10 }}>
                      <label className="lab" htmlFor="site-adminPath">
                        后台路径
                      </label>
                      <input
                        className="inp"
                        id="site-adminPath"
                        value={siteFields.adminPath}
                        onChange={(event) =>
                          setSiteFields({
                            ...siteFields,
                            adminPath: event.target.value,
                          })
                        }
                      />
                      <label className="lab" htmlFor="site-coursesApi">
                        课程接口
                      </label>
                      <input
                        className="inp"
                        id="site-coursesApi"
                        value={siteFields.coursesApi}
                        onChange={(event) =>
                          setSiteFields({
                            ...siteFields,
                            coursesApi: event.target.value,
                          })
                        }
                      />
                      <label className="lab" htmlFor="site-dashboardApi">
                        仪表盘接口
                      </label>
                      <input
                        className="inp"
                        id="site-dashboardApi"
                        value={siteFields.dashboardApi}
                        onChange={(event) =>
                          setSiteFields({
                            ...siteFields,
                            dashboardApi: event.target.value,
                          })
                        }
                      />
                      <label className="lab" htmlFor="site-coursePath">
                        课程页路径
                      </label>
                      <input
                        className="inp"
                        id="site-coursePath"
                        value={siteFields.coursePath}
                        onChange={(event) =>
                          setSiteFields({
                            ...siteFields,
                            coursePath: event.target.value,
                          })
                        }
                      />
                    </div>
                  </details>
                  <label className="lab" htmlFor="site-logo">
                    站点图标（本机路径，可选）
                  </label>
                  <input
                    className="inp"
                    id="site-logo"
                    value={siteFields.logo}
                    onChange={(event) =>
                      setSiteFields({
                        ...siteFields,
                        logo: event.target.value,
                      })
                    }
                  />
                  <div className="btns">
                    <button
                      type="button"
                      className="btn pri"
                      onClick={() => void runSiteTest()}
                    >
                      测试连接
                    </button>
                    <button
                      type="button"
                      className="btn"
                      aria-label="保存站点设置"
                      onClick={saveSite}
                    >
                      保存
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {data.siteOn ? (
          <>
            <Section title="收入来源" />
            <div className="panel">
              <div className="btns">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    data.siteSalesOnly
                      ? void runSalesSync()
                      : void runSyncSite()
                  }
                >
                  同步{data.siteName || "知识站"}数据
                </button>
              </div>
            </div>
          </>
        ) : null}

        {data.actions.length ? (
          <div className="panel system-actions">
            <h3>操作记录</h3>
            {data.actions.map((action, index) => (
              <div className="prow" key={index}>
                <span>{action.label}</span>
                <span>
                  {action.done ? (action.ok ? "完成" : "出错") : "进行中"}
                </span>
                {action.done && !action.ok ? (
                  <span className="d">{action.tail}</span>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        <div className="sys-2col">
          <div className="panel sys-tasks">
            <div className="ph">
              <h3>自动任务</h3>
            </div>
            <div className="sys-scroll">
              <dl className="kv">
                <dt>每 5 分钟</dt>
                <dd>检查有没有到点要取链接的期数，提醒还没点发布的平台</dd>
                <dt>每天 9 点后</dt>
                <dd>
                  体检一次，有平台掉线才通知（上次：
                  {health?.doctorDay || "还没做"}）
                </dd>
                <dt>每天 10 点后</dt>
                <dd>
                  采流量和粉丝，发飞书日报（上次：
                  {health?.metricsDay || "还没采"}）
                </dd>
                <dt>新一期发布后</dt>
                <dd>头 72 小时每 6 小时采一次流量</dd>
              </dl>
            </div>
          </div>
          <div className="panel sys-feed">
            <div className="ph">
              <h3>最近动态</h3>
            </div>
            <div className="sys-scroll">
              {data.feed.length ? (
                data.feed.map((feed, index) => (
                  <div className="fd" key={index}>
                    <span className="tm">
                      {when(feed.ts).split(" ")[1]}
                    </span>
                    <span className="ep">
                      {feed.nick || <span className="plat-tag">平台</span>}
                    </span>
                    <span>{feed.platform}</span>
                    <span className="rs">
                      {feed.action}
                      {feed.result ? ` · ${feed.result}` : ""}
                    </span>
                  </div>
                ))
              ) : (
                <div className="empty" style={{ height: 60 }}>
                  还没有动态
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </LegacyShadow>
  );
}
