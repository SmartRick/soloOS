import { useCallback, useEffect, useState } from "react";
import { api, type LegacyPublishWidgetGuide } from "../api";

const BODY_STYLE: React.CSSProperties = {
  fontFamily:
    "-apple-system,'PingFang SC',sans-serif",
  margin: 0,
  padding: "22px 18px 40px",
  background: "#f6f1e6",
  color: "#1c1a16",
  lineHeight: 1.6,
  minHeight: "100%",
  boxSizing: "border-box",
  overflow: "auto",
};

const BUTTON_STYLE: React.CSSProperties = {
  width: "100%",
  height: 50,
  border: 0,
  borderRadius: 14,
  background: "#1c1a16",
  color: "#fff",
  fontSize: 17,
  fontWeight: 800,
  margin: "14px 0",
  cursor: "pointer",
};

const PRE_STYLE: React.CSSProperties = {
  background: "#fff",
  borderRadius: 12,
  padding: 12,
  fontSize: 11,
  maxHeight: 220,
  overflow: "auto",
  whiteSpace: "pre-wrap",
  wordBreak: "break-all",
  fontFamily: "monospace",
  boxSizing: "content-box",
};

export function OperationsWidgetPage() {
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

  if (error)
    return (
      <div style={BODY_STYLE}>
        <p>出错了：{error}</p>
      </div>
    );

  if (!data)
    return (
      <div style={BODY_STYLE}>
        <p>加载中…</p>
      </div>
    );

  if (!data.enabled)
    return (
      <div style={BODY_STYLE}>
        <p>还未启用小组件，请先配置。</p>
      </div>
    );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.code);
      setCopied(true);
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      const pre = document.querySelector(".widget-code");
      if (pre && selection) {
        range.selectNodeContents(pre);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setCopied(true);
    }
  };

  return (
    <div style={BODY_STYLE}>
      <h1 style={{ fontSize: 24, margin: "0 0 6px" }}>🌾 麦田小组件</h1>
      <ol style={{ paddingLeft: 20, fontSize: 15 }}>
        <li style={{ margin: "6px 0" }}>
          App Store 安装 <b>Scriptable</b>（免费）
        </li>
        <li style={{ margin: "6px 0" }}>
          点下面的按钮复制脚本（自动更新的加载器，只需粘贴这一次）
        </li>
        <li style={{ margin: "6px 0" }}>
          打开 Scriptable → 右上角 <b>＋</b> → 粘贴 → 标题改成「麦田」；已经有「麦田」脚本的，打开它全选、粘贴覆盖
        </li>
        <li style={{ margin: "6px 0" }}>
          长按桌面 → 左上角 <b>＋</b> → 搜 Scriptable → 选中号 → 添加；长按小组件 → 编辑小组件 → Script 选「麦田」
        </li>
        <li style={{ margin: "6px 0" }}>
          锁屏：长按锁屏 → 自定 → 添加小组件 → Scriptable → 同样选「麦田」
        </li>
      </ol>
      <button type="button" style={BUTTON_STYLE} onClick={() => void copy()}>
        {copied ? "已复制 ✓" : "复制脚本"}
      </button>
      <p style={{ fontSize: 13, color: "#7a7160" }}>
        以后小组件改样式，手机上会自动用上新版，不用再粘贴。脚本里带着小组件口令，只能读汇总数字（粉丝、播放、站点近 7 天），打不开麦田别的页面。别发给别人；泄露了在 config.json 换一个 widgetToken 即可。
      </p>
      <pre className="widget-code" style={PRE_STYLE}>
        {data.code}
      </pre>
    </div>
  );
}
