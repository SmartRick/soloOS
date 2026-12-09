import { useMemo } from "react";
import {
  EChart,
  ECHART_TOOLTIP_BASE,
  escapeTooltipHtml,
  platformColor,
  type EChartsCoreOption,
} from "./EChart";
import { fmt, pad } from "./publish-format";
import { LEGACY_PLATFORM_NAMES } from "./legacy-names";

export interface LegacyLinePoint {
  platform: string;
  name: string;
  pts: Array<[number, number]>;
}

function formatAxisTime(ts: number): string {
  const date = new Date(ts);
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:00`;
}

function formatCompactAxis(value: number): string {
  if (value >= 100000) return `${(value / 10000).toFixed(0)}万`;
  if (value >= 10000) return `${(value / 10000).toFixed(1).replace(/\.0$/, "")}万`;
  return fmt(value);
}

function resolvePlatformKey(item: LegacyLinePoint): string {
  if (Object.hasOwn(LEGACY_PLATFORM_NAMES, item.platform)) return item.platform;
  return (
    Object.keys(LEGACY_PLATFORM_NAMES).find(
      (key) => LEGACY_PLATFORM_NAMES[key] === item.name,
    ) ?? "xhs"
  );
}

export function LegacyLineChart({
  series: allSeries,
}: {
  series: LegacyLinePoint[];
}) {
  const validSeries = useMemo(
    () => allSeries.filter((item) => item.pts.length >= 2),
    [allSeries],
  );

  const hasEnoughSpan = useMemo(() => {
    const all = allSeries.flatMap((item) => item.pts);
    if (!validSeries.length || !all.length) return false;
    const minX = Math.min(...all.map((point) => point[0]));
    const maxX = Math.max(...all.map((point) => point[0]));
    return maxX - minX >= 3600e3;
  }, [allSeries, validSeries]);

  const option = useMemo<EChartsCoreOption>(() => {
    const showLegend = validSeries.length > 1;
    return {
      animationDuration: 380,
      animationEasing: "cubicOut",
      grid: {
        left: 54,
        right: 18,
        top: showLegend ? 32 : 16,
        bottom: 24,
        containLabel: false,
      },
      legend: showLegend
        ? {
            top: 0,
            left: 0,
            icon: "roundRect",
            itemWidth: 10,
            itemHeight: 3,
            itemGap: 14,
            textStyle: { color: "#6e6e73", fontSize: 11.5 },
          }
        : undefined,
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: "axis",
        axisPointer: {
          type: "line",
          lineStyle: { color: "rgba(15, 23, 42, 0.16)", type: "dashed" },
        },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          if (!list.length) return "";
          const first = list[0] as { value?: [number, number] };
          const ts = first.value?.[0];
          const head =
            typeof ts === "number" && Number.isFinite(ts)
              ? `<div style="font-weight:600;margin-bottom:4px;color:#1d1d1f">${escapeTooltipHtml(formatAxisTime(ts))}</div>`
              : "";
          const rows = [...list]
            .sort((a, b) => {
              const va = (a as { value?: [number, number] }).value?.[1] ?? 0;
              const vb = (b as { value?: [number, number] }).value?.[1] ?? 0;
              return vb - va;
            })
            .map((entry) => {
              const item = entry as {
                color?: string;
                seriesName?: string;
                value?: [number, number];
              };
              const val = item.value?.[1];
              return `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;line-height:1.65">
                <span style="display:inline-flex;align-items:center;gap:6px;color:#52525b">
                  <i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${escapeTooltipHtml(item.color ?? "#0071e3")}"></i>
                  ${escapeTooltipHtml(item.seriesName ?? "")}
                </span>
                <b style="color:#1d1d1f;font-weight:600">${val == null ? "–" : fmt(val)}</b>
              </div>`;
            })
            .join("");
          return head + rows;
        },
      },
      xAxis: {
        type: "time",
        boundaryGap: false,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: {
          color: "#86868b",
          fontSize: 10.5,
          hideOverlap: true,
          formatter: (val: number) => formatAxisTime(val),
        },
      },
      yAxis: {
        type: "value",
        min: 0,
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: {
          lineStyle: { color: "rgba(15, 23, 42, 0.065)", type: "dashed" },
        },
        axisLabel: {
          color: "#86868b",
          fontSize: 10.5,
          formatter: (val: number) => formatCompactAxis(val),
        },
      },
      series: validSeries.map((item) => {
        const key = resolvePlatformKey(item);
        const color = platformColor(key);
        const sorted = [...item.pts].sort((a, b) => a[0] - b[0]);
        return {
          name: item.name,
          type: "line",
          smooth: 0.25,
          showSymbol: sorted.length <= 12,
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { width: 2.2, color },
          itemStyle: { color, borderColor: "#ffffff", borderWidth: 1.5 },
          emphasis: { focus: "series" },
          data: sorted,
        };
      }),
    };
  }, [validSeries]);

  if (!hasEnoughSpan) {
    return (
      <div className="chartbox">
        <div className="empty">
          采样还不够，攒到两次以上（间隔几小时）这里会画出每个平台的走势
        </div>
      </div>
    );
  }

  return (
    <div className="chartbox">
      <EChart option={option} ariaLabel="各平台走势图" />
    </div>
  );
}
