import { shortDate } from "@/components/issues/meta";

/**
 * Hero tile trend: the last 30 days as a line that fills its box, with the starting point
 * as a dashed reference. Plain SVG, no chart library.
 */
export function TrendChart({
  points,
  baseline,
  label,
}: {
  points: { date: string; value: number }[];
  baseline: number | null;
  label: string;
}) {
  if (points.length < 2) {
    return (
      <div className="relative flex min-h-24 flex-1 flex-col justify-center">
        <span aria-hidden className="border-t border-dashed border-line-strong" />
        <span className="absolute right-0 bottom-0 text-[12px] text-muted">
          Trend starts at the second scan
        </span>
      </div>
    );
  }
  const values = points.map((p) => p.value);
  const all = baseline === null ? values : [...values, baseline];
  const lo = Math.min(...all);
  const span = Math.max(...all) - lo || 1;
  // 8% padding top and bottom so the line never touches the edge.
  const y = (v: number) => 92 - ((v - lo) / span) * 84;
  const d = values
    .map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 100).toFixed(2)},${y(v).toFixed(2)}`)
    .join(" ");
  return (
    <div className="flex min-h-24 flex-1 flex-col gap-1.5">
      <div className="relative min-h-0 flex-1">
        <svg
          role="img"
          aria-label={label}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
        >
          {baseline !== null ? (
            <line
              x1="0"
              x2="100"
              y1={y(baseline)}
              y2={y(baseline)}
              stroke="var(--border-strong)"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          <path
            d={d}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          aria-hidden
          className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent"
          style={{ left: "100%", top: `${y(values[values.length - 1]!)}%` }}
        />
      </div>
      <div aria-hidden className="tabular flex justify-between text-[12px] text-muted">
        <span>{shortDate(points[0]!.date)}</span>
        <span>{shortDate(points[points.length - 1]!.date)}</span>
      </div>
    </div>
  );
}
