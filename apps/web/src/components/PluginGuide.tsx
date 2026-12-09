import { useState } from "react";
import {
  ArrowSquareOutIcon,
  ChartBarIcon,
  CheckCircleIcon,
  FolderOpenIcon,
  MagicWandIcon,
  PuzzlePieceIcon,
  ShieldCheckIcon,
  SparkleIcon,
} from "@phosphor-icons/react";
import { api, type LegacyPublishBoard } from "../api";
import { PathPickerInput } from "./PathPickerInput";
import { Button } from "./ui";
import { Panel } from "./WorkspaceUi";

export function isPluginMissingMessage(message: string): boolean {
  if (!message) return false;
  return (
    message.includes("还没装麦田发布助手") ||
    message.includes("尚未启用麦田发布助手") ||
    message.includes("eaaipbilkhibicihiollecmbpneikpnj")
  );
}

export function PluginCapabilitiesGrid() {
  return (
    <div className="sys-cap-grid">
      <div className="sys-cap-card">
        <div className="sys-cap-icon">
          <MagicWandIcon size={18} weight="duotone" />
        </div>
        <strong>自动打开上传页并填表</strong>
        <p>把每期视频的标题、正文、标签、封面与定时，自动填进 B站、抖音、小红书、视频号、YouTube、X 等后台。</p>
      </div>
      <div className="sys-cap-card">
        <div className="sys-cap-icon">
          <ChartBarIcon size={18} weight="duotone" />
        </div>
        <strong>同步链接、粉丝与历史作品</strong>
        <p>在专用 Chrome 里复用你的登录态，检查掉线、取回已发链接，并采集粉丝趋势与历史账号作品数据。</p>
      </div>
      <div className="sys-cap-card">
        <div className="sys-cap-icon is-safe">
          <ShieldCheckIcon size={18} weight="duotone" />
        </div>
        <strong>国内平台永远只填不发</strong>
        <p>独立资料目录不干扰日常浏览器；国内平台填完自动停在「等你点发布」，最终确认权始终在你手里。</p>
      </div>
    </div>
  );
}

export function PluginGuideModal({
  plugin,
  demo = false,
  onClose,
  onResolved,
}: {
  plugin?: LegacyPublishBoard["health"]["plugin"] | null;
  demo?: boolean;
  onClose: () => void;
  onResolved?: (message: string) => Promise<void> | void;
}) {
  const [customDir, setCustomDir] = useState(plugin?.dir ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");

  const useBuiltin = async () => {
    setBusy(true);
    setErr("");
    setStatus("");
    try {
      const res = await api.publishUseBuiltinPlugin();
      const msg = `已启用仓库内置自研插件${res.builtin.version ? ` v${res.builtin.version}` : ""}（无需访问 Chrome 商店）。`;
      setStatus(msg);
      await onResolved?.(msg);
      onClose();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const applyCustomDir = async () => {
    if (!customDir.trim()) return;
    setBusy(true);
    setErr("");
    setStatus("");
    try {
      await api.updatePublishSettings({
        plugin: "local",
        pluginDir: customDir.trim(),
      });
      const msg = "已切换为指定的本地发布助手目录。";
      setStatus(msg);
      await onResolved?.(msg);
      onClose();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openStoreInDedicatedChrome = async () => {
    setBusy(true);
    setErr("");
    setStatus("");
    try {
      await api.publishOpenPluginStore();
      setStatus("已在「专用 Chrome」中打开应用商店页面：请点击「添加至 Chrome」，装完后回到本页点击「重新检测」。");
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const storeUrl =
    plugin?.storeUrl ||
    "https://chromewebstore.google.com/detail/eaaipbilkhibicihiollecmbpneikpnj";

  return (
    <Panel
      wide
      title="启用「麦田发布助手」"
      description="它是连接麦田中控与各平台创作者后台的浏览器扩展，只需 10 秒完成配置。"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="sys-guide-body">
        <PluginCapabilitiesGrid />

        {err ? (
          <div className="sys-guide-msg is-err" role="alert">
            {err}
          </div>
        ) : null}
        {status ? (
          <div className="sys-guide-msg is-ok" role="status">
            <CheckCircleIcon size={15} /> {status}
          </div>
        ) : null}

        <div className="sys-guide-options">
          {plugin?.builtinDir ? (
            <div className="sys-guide-opt is-recommended">
              <div className="sys-guide-opt-head">
                <div>
                  <span className="sys-badge-rec">
                    <SparkleIcon size={11} weight="fill" /> 推荐 · 最简单
                  </span>
                  <h4>方式一：一键启用内置自研插件</h4>
                  <p>
                    已检测到本仓库内置插件目录
                    {plugin.builtinVersion ? `（v${plugin.builtinVersion}）` : ""}
                    ，免翻墙、免去商店安装，点击即可直接用于自动填表与采数。
                  </p>
                  <code className="sys-code-path">{plugin.builtinDir}</code>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy || demo}
                  onClick={() => void useBuiltin()}
                >
                  <PuzzlePieceIcon size={14} /> 一键启用
                </Button>
              </div>
            </div>
          ) : null}

          <div className="sys-guide-opt">
            <h4>
              <FolderOpenIcon size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              {plugin?.builtinDir ? "方式二" : "方式一"}：选择本地插件目录
            </h4>
            <p>
              如果你有自研或下载解压好的插件文件夹（包含 <code>manifest.json</code> 与{" "}
              <code>lib/publish.js</code>），可以直接选择或粘贴路径。
            </p>
            <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
              <div style={{ flex: "1 1 280px" }}>
                <PathPickerInput
                  mode="directory"
                  title="选择麦田发布助手目录"
                  placeholder="例如 G:\project\...\apps\extension\dist"
                  value={customDir}
                  disabled={busy}
                  demo={demo}
                  onChange={setCustomDir}
                />
              </div>
              <Button
                size="sm"
                variant="primary"
                disabled={busy || demo || !customDir.trim()}
                onClick={() => void applyCustomDir()}
              >
                应用此目录
              </Button>
            </div>
          </div>

          <div className="sys-guide-opt">
            <div className="sys-guide-opt-head">
              <div>
                <h4>{plugin?.builtinDir ? "方式三" : "方式二"}：在专用 Chrome 安装商店版</h4>
                <p>
                  注意：<strong>不要</strong>装在你的日常浏览器里。请点右侧按钮由麦田唤起「专用 Chrome」打开商店页，点击「添加至 Chrome」后再回到此页检测。
                </p>
              </div>
              <div className="row wrap" style={{ gap: 6, flexShrink: 0 }}>
                {!demo ? (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void openStoreInDedicatedChrome()}
                  >
                    在专用 Chrome 打开商店
                  </Button>
                ) : null}
                <a
                  href={storeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sys-ext-link"
                >
                  查看商店页 <ArrowSquareOutIcon size={13} />
                </a>
              </div>
            </div>
          </div>
        </div>

        <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
          {onResolved ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                void onResolved("已重新检测发布助手状态");
                onClose();
              }}
            >
              重新检测
            </Button>
          ) : null}
          <Button size="sm" onClick={onClose}>
            稍后再说
          </Button>
        </div>
      </div>
    </Panel>
  );
}
