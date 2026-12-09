import { useMemo } from "react";
import {
  EChart,
  ECHART_TOOLTIP_BASE,
  escapeTooltipHtml,
  hexToRgba,
  type EChartsCoreOption,
} from "./EChart";
import { formatNumber } from "./ui";

export interface MetricChartPoint {
  label: string;
  value: number;
}

export function MetricChart({
  points,
  height = 140,
  color = "#0071e3",
  ariaLabel = "趋势图",
  valueFormatter = formatNumber,
  empty = "还没有足够的历史采样",
}: {
  points: MetricChartPoint[];
  height?: number;
  color?: string;
  ariaLabel?: string;
  valueFormatter?: (value: number) => string;
  empty?: string;
}) {
  const valid = useMemo(
    () => points.filter((point) => Number.isFinite(point.value)),
    [points],
  );

  const option = useMemo<EChartsCoreOption>(() => {
    const labels = valid.map((p) => p.label);
    const values = valid.map((p) => p.value);
    const minVal = values.length ? Math.min(...values) : 0;
    const maxVal = values.length ? Math.max(...values) : 0;
    const tightMin =
      minVal > 0 && maxVal - minVal < minVal * 0.25
        ? Math.max(0, Math.floor(minVal * 0.96))
        : 0;
    return {
      animationDuration: 360,
      animationEasing: "cubicOut",
      grid: {
        left: 6,
        right: 8,
        top: 10,
        bottom: 22,
        containLabel: true,
      },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "axis",
        axisPointer: {
          type: "line",
          lineStyle: { color: hexToRgba(color, 0.3), type: "dashed" },
        },
        formatter: (params: unknown) => {
          const entry = (Array.isArray(params) ? params[0] : params) as
            | { name?: string; value?: number }
            | undefined;
          if (!entry) return "";
          return `<div style="display:flex;flex-direction:column;gap:2px">
            <span style="font-size:11px;color:#86868b">${escapeTooltipHtml(entry.name ?? "")}</span>
            <b style="font-size:13px;color:#1d1d1f">${escapeTooltipHtml(valueFormatter(Number(entry.value ?? 0)))}</b>
          </div>`;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: "#86868b",
          fontSize: 10,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: "value",
        min: tightMin,
        splitNumber: 2,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: "rgba(15,23,42,0.06)", type: "dashed" } },
        axisLabel: {
          color: "#86868b",
          fontSize: 10,
          formatter: (val: number) => valueFormatter(val),
        },
      },
      series: [
        {
          type: "line",
          smooth: 0.3,
          showSymbol: valid.length <= 16,
          symbol: "circle",
          symbolSize: 5,
          data: values,
          lineStyle: { width: 2, color },
          itemStyle: { color, borderColor: "#ffffff", borderWidth: 1.5 },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: hexToRgba(color, 0.22) },
                { offset: 1, color: hexToRgba(color, 0.01) },
              ],
            },
          },
        },
      ],
    };
  }, [valid, color, valueFormatter]);

  if (valid.length < 2) {
    return <div className="metric-chart-empty">{empty}</div>;
  }

  return (
    <div className="metric-chart" style={{ height }}>
      <EChart option={option} ariaLabel={ariaLabel} />
    </div>
  );
}
