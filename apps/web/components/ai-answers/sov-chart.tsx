export interface SovPoint {
  /** Monday of the week, YYYY-MM-DD (UTC). */
  week: string;
  /** Share of voice, 0 to 100. */
  value: number;
  answers: number;
}

const W = 600;
const H = 160;
const PAD = 8;

const weekLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** Small SVG line chart of weekly share of voice. Needs at least two weeks to draw a trend. */
export function SovChart({ points }: { points: SovPoint[] }) {
  if (points.length < 2) {
    const only = points[0];
    return (
      <div className="flex min-h-[160px] flex-1 flex-col justify-center gap-1 rounded-[8px] border border-dashed border-line-strong px-4 py-3 text-[13px]">
        <p className="font-medium">Not enough weeks for a trend yet.</p>
        <p className="text-muted">
          {only
            ? `One week so far (week of ${weekLabel(only.week)}): ${only.value}% from ${only.answers} answers. The line starts after the second weekly run.`
            : "Oracle needs answers to questions that do not name the brand. The line starts after two weekly runs."}
        </p>
      </div>
    );
  }
  const x = (i: number) => PAD + (i / (points.length - 1)) * (W - PAD * 2);
  const y = (v: number) => H - PAD - (v / 100) * (H - PAD * 2);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const last = points[points.length - 1]!;
  return (
    <figure className="m-0 flex flex-col gap-2">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block h-[160px] w-full"
          role="img"
          aria-label={`Share of voice by week: ${points.map((p) => `week of ${weekLabel(p.week)} ${p.value}%`).join(", ")}.`}
        >
          {[0, 50, 100].map((g) => (
            <line
              key={g}
              x1={0}
              x2={W}
              y1={y(g)}
              y2={y(g)}
              stroke="var(--border)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path
            d={d}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span aria-hidden className="tabular absolute top-0 left-0 font-mono text-[12px] text-muted">
          100%
        </span>
        <span aria-hidden className="tabular absolute bottom-0 left-0 font-mono text-[12px] text-muted">
          0%
        </span>
      </div>
      <figcaption className="tabular flex justify-between font-mono text-[12px] text-muted">
        <span>{weekLabel(points[0]!.week)}</span>
        <span>
          {weekLabel(last.week)}: {last.value}%
        </span>
      </figcaption>
    </figure>
  );
}
