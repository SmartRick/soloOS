import { useEffect, useRef } from "react";
import { fmt } from "./publish-format";
import { niceMax } from "./board-model";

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

function drawColumns(
  element: HTMLElement,
  rows: Array<{ x: string; y: number | null }>,
  unit = "",
) {
  const width = element.clientWidth;
  const height = element.clientHeight;
  if (width < 60 || height < 60 || !rows.length) return;
  const value = (input: number | null) =>
    input == null
      ? "–"
      : unit === "¥"
        ? input.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })
        : fmt(input);
  const L = 52;
  const R = 6;
  const T = 18;
  const B = 20;
  const n = rows.length;
  const pw = width - L - R;
  const ph = height - T - B;
  const band = pw / n;
  const bw = Math.min(24, Math.max(2, band - 4));
  const top = niceMax(Math.max(...rows.map((row) => row.y ?? 0), 1));
  const Y = (input: number) => T + ph - (input / top) * ph;
  const id = `g${Math.random().toString(36).slice(2, 7)}`;
  let svg = `<svg width="${width}" height="${height}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0071e3"/><stop offset="1" stop-color="#0071e3" stop-opacity=".45"/></linearGradient></defs>`;
  for (const tick of [0, top / 2, top])
    svg += `<line x1="${L}" x2="${width - R}" y1="${Y(tick)}" y2="${Y(tick)}" stroke="rgba(0,0,0,.07)"/><text x="${L - 6}" y="${Y(tick) + 4}" text-anchor="end">${unit}${tick >= 10000 ? `${tick / 10000}万` : fmt(tick)}</text>`;
  rows.forEach((row, index) => {
    const x = L + index * band + (band - bw) / 2;
    const valueY = row.y ?? 0;
    const bh = (valueY / top) * ph;
    const y = Y(valueY);
    const rr = Math.min(5, bh, bw / 2);
    if (valueY > 0)
      svg += `<path class="bar" style="animation-delay:${index * 14}ms" opacity="${index >= n - 7 ? 1 : 0.42}" d="M${x.toFixed(1)},${(T + ph).toFixed(1)} V${(y + rr).toFixed(1)} q0,${-rr} ${rr},${-rr} h${(bw - 2 * rr).toFixed(1)} q${rr},0 ${rr},${rr} V${(T + ph).toFixed(1)} Z" fill="url(#${id})"/>`;
    if ((index % 5 === 0 && n - 1 - index > 4) || index === n - 1)
      svg += `<text x="${(x + bw / 2).toFixed(1)}" y="${height - 5}" text-anchor="${index === n - 1 ? "end" : "middle"}">${escapeHtml(row.x)}</text>`;
    svg += `<rect x="${(L + index * band).toFixed(1)}" y="${T}" width="${band.toFixed(1)}" height="${ph}" fill="transparent" data-tip="${escapeHtml(row.x)}  ${unit}${value(row.y)}"/>`;
  });
  const maximum = rows.reduce(
    (best, row, index) =>
      (row.y ?? 0) > (rows[best]?.y ?? 0) ? index : best,
    0,
  );
  if ((rows[maximum]?.y ?? 0) > 0)
    svg += `<text x="${(L + maximum * band + band / 2).toFixed(1)}" y="${Y(rows[maximum]!.y ?? 0) - 5}" text-anchor="middle" style="fill:var(--t1);font-weight:600">${unit}${value(rows[maximum]!.y)}</text>`;
  element.innerHTML = `${svg}</svg>`;
}

export function LegacyColumnChart({
  rows,
  unit = "",
}: {
  rows: Array<{ x: string; y: number | null }>;
  unit?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const draw = () => drawColumns(element, rows, unit);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [rows, unit]);
  return <div className="chartbox" ref={ref} />;
}
