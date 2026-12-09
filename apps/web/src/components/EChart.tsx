import { useEffect, useRef, type CSSProperties } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, PieChart, FunnelChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  FunnelChart,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export type { EChartsCoreOption };

/** Platform colors matching tokens.css `--p-*` so ECharts canvas renders crisp hex/rgba values */
export const ECHART_PLATFORM_COLORS: Record<string, string> = {
  bilibili: "#00a1d6",
  douyin: "#1d1d1f",
  xhs: "#ff2442",
  xiaohongshu: "#ff2442",
  channels: "#fa9d3b",
  kuaishou: "#ff6600",
  zhihu: "#0084ff",
  youtube: "#a8071a",
  x: "#6e6e73",
  wechat: "#07c160",
  instagram: "#d6246e",
  threads: "#101010",
  zsz: "#0071e3",
};

export function platformColor(platform: string, fallback = "#0071e3"): string {
  return ECHART_PLATFORM_COLORS[platform] ?? fallback;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0]! + clean[0]!, 16);
    const g = Number.parseInt(clean[1]! + clean[1]!, 16);
    const b = Number.parseInt(clean[2]! + clean[2]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

export function escapeTooltipHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[ch] ?? ch,
  );
}

/** Shared Apple-light glass tooltip styling for all ECharts instances */
export const ECHART_TOOLTIP_BASE = {
  backgroundColor: "rgba(255, 255, 255, 0.96)",
  borderColor: "rgba(15, 23, 42, 0.08)",
  borderWidth: 1,
  padding: [8, 11],
  confine: true,
  textStyle: {
    color: "#1d1d1f",
    fontSize: 12,
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
  },
  extraCssText:
    "border-radius:10px;box-shadow:0 8px 24px rgba(15,23,42,0.12);backdrop-filter:blur(8px);font-variant-numeric:tabular-nums;",
} as const;

export function EChart({
  option,
  className,
  style,
  ariaLabel,
  notMerge = true,
}: {
  option: EChartsCoreOption;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
  notMerge?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const optionRef = useRef(option);
  optionRef.current = option;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const ensureAndResize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w <= 0 || h <= 0) return;
      if (!instanceRef.current) {
        const chart = echarts.init(el, undefined, {
          renderer: "canvas",
          devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        });
        instanceRef.current = chart;
        chart.setOption(optionRef.current, { notMerge: true, lazyUpdate: false });
      } else {
        instanceRef.current.resize({ width: w, height: h });
      }
    };

    ensureAndResize();
    const observer = new ResizeObserver(ensureAndResize);
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (instanceRef.current) {
        instanceRef.current.dispose();
        instanceRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    chart.setOption(option, { notMerge, lazyUpdate: true });
  }, [option, notMerge]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: "100%", height: "100%", ...style }}
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
    />
  );
}
