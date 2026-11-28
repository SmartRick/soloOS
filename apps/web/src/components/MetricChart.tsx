import { formatNumber } from "./ui";

export interface MetricChartPoint {
  label: string;
  value: number;
}

export function MetricChart({
  points,
  height = 128,
  color = "#7b5cff",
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
  const valid = points.filter((point) => Number.isFinite(point.value));
  if (valid.length < 2)
    return <div className="metric-chart-empty">{empty}</div>;
  const width = 640;
  const padX = 6;
  const padY = 10;
  const max = Math.max(1, ...valid.map((point) => point.value));
  const min = Math.min(0, ...valid.map((point) => point.value));
  const range = max - min || 1;
  const coords = valid.map((point, index) => {
    const x =
      padX + (index / Math.max(1, valid.length - 1)) * (width - padX * 2);
    const y =
      height - padY - ((point.value - min) / range) * (height - padY * 2);
    return { ...point, x, y };
  });
  const line = coords
    .map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${coords.at(-1)!.x.toFixed(1)},${height - padY} L${coords[0]!.x.toFixed(1)},${height - padY} Z`;
  return (
    <div className="metric-chart" style={{ height }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id={`chart-${color.replace("#", "")}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1="0"
            x2={width}
            y1={height * ratio}
            y2={height * ratio}
            stroke="#e8ebf0"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path d={area} fill={`url(#chart-${color.replace("#", "")})`} />
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        {coords.map((point) => (
          <circle
            key={point.label}
            cx={point.x}
            cy={point.y}
            r="2.5"
            fill="#fff"
            stroke={color}
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div className="metric-chart-labels">
        <span>{valid[0]!.label}</span>
        <strong>{valueFormatter(valid.at(-1)!.value)}</strong>
        <span>{valid.at(-1)!.label}</span>
      </div>
    </div>
  );
}
