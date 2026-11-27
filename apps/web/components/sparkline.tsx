/** Tiny line chart. Renders a flat baseline when there is no data yet. */
export function Sparkline({
  values,
  label,
  width = 72,
  height = 24,
  className,
}: {
  values: number[];
  label: string;
  width?: number;
  height?: number;
  className?: string;
}) {
  const pts = values.length > 1 ? values : [0, 0];
  const max = Math.max(1, ...pts);
  const step = width / (pts.length - 1);
  const d = pts
    .map(
      (v, i) =>
        `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`,
    )
    .join(" ");
  const hasData = values.some((v) => v > 0);
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
    >
      <path
        d={d}
        fill="none"
        stroke={hasData ? "var(--accent)" : "var(--border-strong)"}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
