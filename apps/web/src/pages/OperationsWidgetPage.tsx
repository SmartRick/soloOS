import { useCallback, useEffect, useState } from "react";
import {
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  DeviceMobileIcon,
} from "@phosphor-icons/react";
import { api, type LegacyPublishWidgetGuide } from "../api";
import { Button } from "../components/ui";
import { Notice } from "../components/WorkspaceUi";
import type { Page } from "../navigation";

export function OperationsWidgetPage({
  onNavigate,
}: {
  onNavigate: (page: Page) => void;
}) {
  const [data, setData] = useState<LegacyPublishWidgetGuide | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await api.publishLegacyWidget(window.location.origin));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = async () => {
    if (!data?.code) return;
    try {
      await navigator.clipboard.writeText(data.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const pre = document.querySelector(".ops-widget-code");
      const selection = window.getSelection();
      if (pre && selection) {
        const range = document.createRange();
        range.selectNodeContents(pre);
        selection.removeAllRanges();
        selection.addRange(range);
        setCopied(true);
      }
    }
  };

  if (error && !data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <h3>加载小组件信息失败</h3>
        <p>{error}</p>
        <Button onClick={() => void load()}>重试</Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="ops-panel ops-empty-hero">
        <p>正在加载手机小组件配置…</p>
      </div>
    );
  }

  if (!data.enabled) {
    return (
      <div className="ops-panel ops-empty-hero">
        <div className="ops-empty-icon">
          <DeviceMobileIcon size={28} weight="duotone" />
        </div>
        <h3>尚未启用手机桌面小组件</h3>
        <p>
          先在「系统与集成 → 基础与安全设置」中设置一个只读访问口令（
          <code>web.widgetToken</code>），保存后即可生成 iOS Scriptable
          桌面小组件脚本，实时查看全平台粉丝与最新一期播放。
        </p>
        <div className="ops-empty-actions">
          <Button variant="primary" onClick={() => onNavigate("system")}>
            前往系统与集成设置 <ArrowRightIcon size={14} />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="ops-widget-wrap">
      <Notice message={error} error onClose={() => setError("")} />

      <section className="ops-panel" style={{ gap: 14 }}>
        <div className="ops-panel-head" style={{ marginBottom: 0 }}>
          <div>
            <h3>iOS 桌面小组件（Scriptable）</h3>
            <p>
              使用只读口令拉取粉丝总数、近 7 天增量与最新一期播放数据，不包含任何写权限。
            </p>
          </div>
          <Button variant="primary" onClick={() => void copy()}>
            {copied ? <CheckIcon size={15} weight="bold" /> : <CopyIcon size={15} />}
            {copied ? "已复制脚本" : "复制加载脚本"}
          </Button>
        </div>

        <div className="ops-steps">
          <div className="ops-step">
            <span className="ops-step-num">1</span>
            <div className="ops-step-body">
              <strong>安装 Scriptable</strong>
              <p>在 iPhone App Store 搜索并安装免费应用 Scriptable。</p>
            </div>
          </div>
          <div className="ops-step">
            <span className="ops-step-num">2</span>
            <div className="ops-step-body">
              <strong>新建脚本并粘贴下方代码</strong>
              <p>打开 Scriptable，点右上角「+」，粘贴复制好的加载脚本并命名为「麦田」。</p>
            </div>
          </div>
          <div className="ops-step">
            <span className="ops-step-num">3</span>
            <div className="ops-step-body">
              <strong>添加到主屏幕</strong>
              <p>长按桌面添加 Scriptable 中号或大号小组件，长按编辑选择脚本「麦田」。远程访问需配合公网/隧道地址。</p>
            </div>
          </div>
        </div>
      </section>

      <section className="ops-panel" style={{ gap: 10 }}>
        <div className="ops-panel-head" style={{ marginBottom: 0 }}>
          <h3>加载脚本</h3>
          <span className="ops-panel-note">自动绑定当前服务地址与只读口令</span>
        </div>
        <pre className="ops-code-box ops-widget-code">{data.code}</pre>
      </section>
    </div>
  );
}
