import { useEffect, useRef } from "react";
import { fmt, pad } from "./publish-format";
import { LEGACY_PLATFORM_NAMES } from "./legacy-names";

export interface LegacyLinePoint {
  platform: string;
  name: string;
  pts: Array<[number, number]>;
}

function niceMax(value: number): number {
  const power = Math.pow(10, Math.floor(Math.log10(Math.max(value, 1))));
  const multiple = value / power;
  return (
    (multiple <= 1
      ? 1
      : multiple <= 1.5
        ? 1.5
        : multiple <= 2
          ? 2
          : multiple <= 3
            ? 3
            : multiple <= 4
              ? 4
              : multiple <= 5
                ? 5
                : multiple <= 7.5
                  ? 7.5
                  : 10) * power
  );
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );
}

function drawLines(element: HTMLElement, allSeries: LegacyLinePoint[]) {
  const width = element.clientWidth;
  const height = element.clientHeight;
  let all = allSeries.flatMap((series) => series.pts);
  if (width < 60 || height < 60) return;
  const series = allSeries.filter((item) => item.pts.length >= 2);
  const span = all.length
    ? Math.max(...all.map((point) => point[0])) -
      Math.min(...all.map((point) => point[0]))
    : 0;
  if (!series.length || span < 3600e3) {
    element.innerHTML =
      '<div class="empty">采样还不够，攒到两次以上（间隔几小时）这里会画出每个平台的走势</div>';
    return;
  }
  all = series.flatMap((item) => item.pts);
  const L = 52;
  const R = 70;
  const T = 14;
  const B = 22;
  const x0 = Math.min(...all.map((point) => point[0]));
  const x1 = Math.max(...all.map((point) => point[0]));
  const top = niceMax(Math.max(...all.map((point) => point[1]), 1));
  const X = (time: number) =>
    L + ((time - x0) / (x1 - x0)) * (width - L - R);
  const Y = (value: number) =>
    T + (height - T - B) - (value / top) * (height - T - B);
  let svg = `<svg width="${width}" height="${height}">`;
  for (const line of [0, top / 2, top]) {
    svg += `<line x1="${L}" x2="${width - R}" y1="${Y(line)}" y2="${Y(line)}" stroke="rgba(42,54,200,.2)"/><text x="${L - 6}" y="${Y(line) + 4}" text-anchor="end">${line >= 10000 ? line / 10000 + "万" : fmt(line)}</text>`;
  }
  series.forEach((item) => {
    const last = item.pts[item.pts.length - 1]!;
    const colorPlatform = Object.hasOwn(
      LEGACY_PLATFORM_NAMES,
      item.platform,
    )
      ? item.platform
      : Object.keys(LEGACY_PLATFORM_NAMES).find(
          (key) => LEGACY_PLATFORM_NAMES[key] === item.name,
        );
    svg += `<polyline points="${item.pts
      .map((point) => `${X(point[0]).toFixed(1)},${Y(point[1]).toFixed(1)}`)
      .join(" ")}" fill="none" stroke="var(--p-${colorPlatform ?? "xhs"})" stroke-opacity="1" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(last[0]).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="4" fill="var(--p-${colorPlatform ?? "xhs"})" stroke="#fff" stroke-width="2" data-tip="${escapeHtml(item.name)}  ${fmt(last[1])}"/><text x="${(X(last[0]) + 8).toFixed(1)}" y="${(Y(last[1]) + 4).toFixed(1)}" style="fill:var(--t2)">${escapeHtml(item.name)}</text>`;
  });
  const formatTime = (time: number) => {
    const date = new Date(time);
    return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:00`;
  };
  svg += `<text x="${L}" y="${height - 5}">${formatTime(x0)}</text><text x="${width - R}" y="${height - 5}" text-anchor="end">${formatTime(x1)}</text>`;
  element.innerHTML = svg + "</svg>";
}

export function LegacyLineChart({ series }: { series: LegacyLinePoint[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const draw = () => drawLines(element, series);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [series]);

  return <div className="chartbox" ref={ref} />;
}
