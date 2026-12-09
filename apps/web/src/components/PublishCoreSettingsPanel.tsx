import { useState } from "react";
import { PathPickerInput } from "./PathPickerInput";
import { Button } from "./ui";
import { Panel } from "./WorkspaceUi";

export interface CoreSettingsForm {
  name: string;
  rootPath: string;
  driver: string;
  plugin: string;
  pluginDir: string;
  chromePort: string;
  chromeProfile: string;
  xHandle: string;
  sampleHours: string;
  keepAliveMinutes: string;
  accountTrafficAuto: boolean;
  webHost: string;
  webKey: string;
  clearWebKey: boolean;
  widgetToken: string;
  clearWidgetToken: boolean;
  webAvatar: string;
  bridge: string;
  tunnelUrl: string;
  accessTeam: string;
  accessAud: string;
  accessEmails: string;
  batchesText: string;
  autoList: string;
  manualList: string;
  keepAliveList: string;
  optKuaishou: boolean;
  optZhihu: boolean;
  optWechat: boolean;
  batches: string[][];
}

export function splitCsvIds(raw: string): string[] {
  return raw
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && s !== "zsz");
}

export function parseCoreSettings(raw: Record<string, unknown>): CoreSettingsForm {
  const web =
    raw.web && typeof raw.web === "object"
      ? (raw.web as Record<string, unknown>)
      : {};
  const access =
    web.access && typeof web.access === "object"
      ? (web.access as Record<string, unknown>)
      : {};
  const tunnel =
    raw.tunnel && typeof raw.tunnel === "object"
      ? (raw.tunnel as Record<string, unknown>)
      : {};
  const batches = Array.isArray(raw.batches)
    ? (raw.batches as unknown[])
        .filter(Array.isArray)
        .map((row) =>
          (row as unknown[]).filter(
            (item): item is string => typeof item === "string" && item !== "zsz",
          ),
        )
    : [];
  const flat = new Set(batches.flat());
  const strList = (v: unknown) =>
    Array.isArray(v)
      ? v.filter((i): i is string => typeof i === "string" && i !== "zsz").join(", ")
      : "";
  return {
    name: String(raw.name ?? "麦田"),
    rootPath: String(raw.rootPath ?? ""),
    driver: String(raw.driver ?? "direct"),
    plugin: String(raw.plugin ?? "store"),
    pluginDir: String(raw.pluginDir ?? ""),
    chromePort: String(raw.chromePort ?? 9333),
    chromeProfile: String(raw.chromeProfile ?? "~/publish-hub/chrome-profile"),
    xHandle: String(raw.xHandle ?? ""),
    sampleHours: String(raw.sampleHours ?? 6),
    keepAliveMinutes: String(raw.keepAliveMinutes ?? 60),
    accountTrafficAuto: raw.accountTrafficAuto === true,
    webHost: String(web.host ?? "127.0.0.1"),
    webKey: "",
    clearWebKey: false,
    widgetToken: "",
    clearWidgetToken: false,
    webAvatar: String(web.avatar ?? ""),
    bridge: String(raw.bridge ?? "http://127.0.0.1:8765"),
    tunnelUrl: String(tunnel.url ?? tunnel.base ?? ""),
    accessTeam: String(access.team ?? ""),
    accessAud: String(access.aud ?? ""),
    accessEmails: strList(access.emails),
    batchesText: batches.map((row) => row.join(", ")).join("\n"),
    autoList: strList(raw.auto),
    manualList: strList(raw.manual),
    keepAliveList: strList(raw.keepAlive),
    optKuaishou: flat.has("kuaishou"),
    optZhihu: flat.has("zhihu"),
    optWechat: flat.has("wechat"),
    batches,
  };
}

export function updateOptionalBatches(
  batches: string[][],
  flags: Record<"kuaishou" | "zhihu" | "wechat", boolean>,
): string[][] {
  const cleaned = batches
    .map((row) =>
      row.filter(
        (id) =>
          id !== "zsz" &&
          (id !== "kuaishou" || flags.kuaishou) &&
          (id !== "zhihu" || flags.zhihu) &&
          (id !== "wechat" || flags.wechat),
      ),
    )
    .filter((row) => row.length > 0);
  const flat = new Set(cleaned.flat());
  const additions = (["kuaishou", "zhihu", "wechat"] as const).filter(
    (id) => flags[id] && !flat.has(id),
  );
  if (additions.length) cleaned.push(additions);
  return cleaned;
}

export function AdvancedPublishModal({
  form,
  busy,
  onClose,
  onSave,
}: {
  form: CoreSettingsForm;
  busy: boolean;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>, message: string) => Promise<void>;
}) {
  const [sampleHours, setSampleHours] = useState(form.sampleHours);
  const [keepAliveMinutes, setKeepAliveMinutes] = useState(form.keepAliveMinutes);
  const [batchesText, setBatchesText] = useState(form.batchesText);
  const [autoList, setAutoList] = useState(form.autoList);
  const [manualList, setManualList] = useState(form.manualList);
  const [keepAliveList, setKeepAliveList] = useState(form.keepAliveList);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const sHours = Number(sampleHours);
    const kMins = Number(keepAliveMinutes);
    const parsedBatches = batchesText
      .split(/\r?\n/)
      .map((line) => splitCsvIds(line))
      .filter((row) => row.length > 0);
    await onSave(
      {
        sampleHours: Number.isFinite(sHours) && sHours > 0 ? sHours : 6,
        keepAliveMinutes: Number.isFinite(kMins) && kMins >= 5 ? kMins : 60,
        batches: parsedBatches.length ? parsedBatches : form.batches,
        auto: splitCsvIds(autoList),
        manual: splitCsvIds(manualList),
        keepAlive: splitCsvIds(keepAliveList),
      },
      "高级发布与批次设置已保存",
    );
    onClose();
  };

  return (
    <Panel
      wide
      title="高级发布与批次设置"
      description="大多数情况下保持默认值即可；仅在需要自定义并发批次、采样频率或保活平台时修改。"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        style={{ display: "grid", gap: 14 }}
        onSubmit={(event) => void submit(event)}
      >
        <div className="ops-grid-2">
          <label className="ops-field">
            <span className="ops-field-label">头 72h 加密采样间隔（小时）</span>
            <input
              type="number"
              min={1}
              className="ops-form-input"
              value={sampleHours}
              disabled={busy}
              onChange={(e) => setSampleHours(e.target.value)}
            />
            <span className="ops-field-hint">新发布 72 小时内的播放采样周期，默认 6 小时。</span>
          </label>
          <label className="ops-field">
            <span className="ops-field-label">登录保活间隔（分钟）</span>
            <input
              type="number"
              min={5}
              className="ops-form-input"
              value={keepAliveMinutes}
              disabled={busy}
              onChange={(e) => setKeepAliveMinutes(e.target.value)}
            />
            <span className="ops-field-hint">后台轻触保活页面的周期，默认 60 分钟。</span>
          </label>
        </div>

        <label className="ops-field">
          <span className="ops-field-label">分批上传编排（每行一批，逗号分隔平台 ID）</span>
          <textarea
            className="ops-form-textarea"
            rows={5}
            value={batchesText}
            disabled={busy}
            onChange={(e) => setBatchesText(e.target.value)}
          />
          <span className="ops-field-hint">
            支持 ID：<code>bilibili</code>、<code>douyin</code>、<code>xhs</code>、<code>channels</code>、<code>kuaishou</code>、<code>zhihu</code>、<code>wechat</code>、<code>youtube</code>、<code>x</code>、<code>instagram</code>、<code>threads</code>。
          </span>
        </label>

        <div className="ops-grid-2">
          <label className="ops-field">
            <span className="ops-field-label">自动提交平台（仅限海外）</span>
            <input
              className="ops-form-input"
              placeholder="x, youtube, instagram, threads"
              value={autoList}
              disabled={busy}
              onChange={(e) => setAutoList(e.target.value)}
            />
            <span className="ops-field-hint">国内平台在后端强制只填不发，不受此项影响。</span>
          </label>
          <label className="ops-field">
            <span className="ops-field-label">人工确认平台</span>
            <input
              className="ops-form-input"
              placeholder="bilibili, douyin, xhs, channels"
              value={manualList}
              disabled={busy}
              onChange={(e) => setManualList(e.target.value)}
            />
          </label>
        </div>

        <label className="ops-field">
          <span className="ops-field-label">定时保活平台（逗号分隔）</span>
          <input
            className="ops-form-input"
            placeholder="channels"
            value={keepAliveList}
            disabled={busy}
            onChange={(e) => setKeepAliveList(e.target.value)}
          />
        </label>

        <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <Button type="button" size="sm" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" size="sm" variant="primary" disabled={busy}>
            {busy ? "保存中…" : "保存高级设置"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

export function AdvancedBrowserModal({
  form,
  busy,
  demo = false,
  onClose,
  onSave,
}: {
  form: CoreSettingsForm;
  busy: boolean;
  demo?: boolean;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>, message: string) => Promise<void>;
}) {
  const [driver, setDriver] = useState(form.driver);
  const [chromePort, setChromePort] = useState(form.chromePort);
  const [chromeProfile, setChromeProfile] = useState(form.chromeProfile);
  const [bridge, setBridge] = useState(form.bridge);
  const [err, setErr] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const port = Number(chromePort);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setErr("Chrome 调试端口须为 1024–65535 的整数");
      return;
    }
    setErr("");
    await onSave(
      {
        driver,
        chromePort: port,
        chromeProfile: chromeProfile.trim() || "~/publish-hub/chrome-profile",
        bridge: bridge.trim() || "http://127.0.0.1:8765",
      },
      "高级浏览器与驱动设置已保存",
    );
    onClose();
  };

  return (
    <Panel
      wide
      title="高级浏览器与驱动设置"
      description="自定义专用 Chrome 的资料目录、调试端口与驱动桥接模式。"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        style={{ display: "grid", gap: 14 }}
        onSubmit={(event) => void submit(event)}
      >
        {err ? (
          <div className="sys-guide-msg is-err" role="alert">
            {err}
          </div>
        ) : null}

        <div className="ops-grid-2">
          <label className="ops-field">
            <span className="ops-field-label">发布驱动模式（driver）</span>
            <select
              className="ops-form-select"
              value={driver}
              disabled={busy}
              onChange={(e) => setDriver(e.target.value)}
            >
              <option value="direct">direct（专用 Chrome 直连，推荐）</option>
              <option value="plugin">plugin（本地开发桥调试模式）</option>
            </select>
            <span className="ops-field-hint">日常使用选 direct，无需手动打开侧边栏。</span>
          </label>
          <label className="ops-field">
            <span className="ops-field-label">专用 Chrome 调试端口</span>
            <input
              type="number"
              min={1024}
              max={65535}
              className="ops-form-input"
              value={chromePort}
              disabled={busy}
              onChange={(e) => setChromePort(e.target.value)}
            />
            <span className="ops-field-hint">默认 9333，仅端口冲突时修改。</span>
          </label>
        </div>

        <div className="ops-field">
          <span className="ops-field-label">专用 Chrome 资料目录（chromeProfile）</span>
          <PathPickerInput
            mode="directory"
            title="选择专用 Chrome 资料目录"
            placeholder="~/publish-hub/chrome-profile"
            value={chromeProfile}
            disabled={busy}
            demo={demo}
            onChange={setChromeProfile}
          />
          <span className="ops-field-hint">保存各平台登录 Cookie，与你的日常浏览器完全隔离。</span>
        </div>

        <label className="ops-field">
          <span className="ops-field-label">开发桥地址（仅 plugin 模式生效）</span>
          <input
            className="ops-form-input"
            placeholder="http://127.0.0.1:8765"
            value={bridge}
            disabled={busy}
            onChange={(e) => setBridge(e.target.value)}
          />
        </label>

        <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <Button type="button" size="sm" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" size="sm" variant="primary" disabled={busy}>
            {busy ? "保存中…" : "保存浏览器设置"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

export function AdvancedSecurityModal({
  form,
  busy,
  demo = false,
  onClose,
  onSave,
}: {
  form: CoreSettingsForm;
  busy: boolean;
  demo?: boolean;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>, message: string) => Promise<void>;
}) {
  const [webHost, setWebHost] = useState(form.webHost);
  const [tunnelUrl, setTunnelUrl] = useState(form.tunnelUrl);
  const [webAvatar, setWebAvatar] = useState(form.webAvatar);
  const [accessTeam, setAccessTeam] = useState(form.accessTeam);
  const [accessAud, setAccessAud] = useState(form.accessAud);
  const [accessEmails, setAccessEmails] = useState(form.accessEmails);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const emails = accessEmails
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const access =
      accessTeam.trim() || accessAud.trim() || emails.length
        ? {
            team: accessTeam.trim(),
            aud: accessAud.trim(),
            emails,
          }
        : null;
    await onSave(
      {
        tunnel: tunnelUrl.trim()
          ? { url: tunnelUrl.trim(), base: tunnelUrl.trim() }
          : null,
        web: {
          host: webHost.trim() || "127.0.0.1",
          avatar: webAvatar.trim(),
          access,
        },
      },
      "高级网络与 Cloudflare Access 设置已保存",
    );
    onClose();
  };

  return (
    <Panel
      wide
      title="高级网络与 Cloudflare Access"
      description="用于局域网/公网穿透访问、小组件自定义头像与零信任身份校验。"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        style={{ display: "grid", gap: 14 }}
        onSubmit={(event) => void submit(event)}
      >
        <div className="ops-grid-2">
          <label className="ops-field">
            <span className="ops-field-label">监听地址（web.host，重启生效）</span>
            <input
              className="ops-form-input"
              placeholder="127.0.0.1"
              value={webHost}
              disabled={busy}
              onChange={(e) => setWebHost(e.target.value)}
            />
            <span className="ops-field-hint">仅本机使用保持 127.0.0.1；对外开放请先设访问口令。</span>
          </label>
          <label className="ops-field">
            <span className="ops-field-label">公网隧道地址（留空清除）</span>
            <input
              className="ops-form-input"
              placeholder="https://maitian.example.com"
              value={tunnelUrl}
              disabled={busy}
              onChange={(e) => setTunnelUrl(e.target.value)}
            />
            <span className="ops-field-hint">用于在飞书提醒卡片中附带可点开的远程看板链接。</span>
          </label>
        </div>

        <div className="ops-field">
          <span className="ops-field-label">手机小组件头像（本地图片或 URL，可选）</span>
          <PathPickerInput
            mode="file"
            title="选择小组件头像图片"
            placeholder="留空使用默认麦田图标，也可粘贴图片 URL"
            value={webAvatar}
            disabled={busy}
            demo={demo}
            filters={[{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp", "svg"] }]}
            onChange={setWebAvatar}
          />
        </div>

        <div className="sys-subbox">
          <div className="sys-subbox-title">Cloudflare Access（全部留空即可清除）</div>
          <div className="ops-grid-2">
            <label className="ops-field">
              <span className="ops-field-label">Team 名称</span>
              <input
                className="ops-form-input"
                placeholder="your-team"
                value={accessTeam}
                disabled={busy}
                onChange={(e) => setAccessTeam(e.target.value)}
              />
            </label>
            <label className="ops-field">
              <span className="ops-field-label">Application AUD</span>
              <input
                className="ops-form-input"
                placeholder="Application Audience Tag"
                value={accessAud}
                disabled={busy}
                onChange={(e) => setAccessAud(e.target.value)}
              />
            </label>
            <label className="ops-field" style={{ gridColumn: "1 / -1" }}>
              <span className="ops-field-label">允许访问邮箱白名单（逗号分隔）</span>
              <input
                className="ops-form-input"
                placeholder="me@example.com"
                value={accessEmails}
                disabled={busy}
                onChange={(e) => setAccessEmails(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <Button type="button" size="sm" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" size="sm" variant="primary" disabled={busy}>
            {busy ? "保存中…" : "保存网络与安全设置"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
