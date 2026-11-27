export interface SourceRow {
  domain: string;
  timesCited: number;
  kind: string | null;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Kind groups and their token colours. Third party kinds without a meaning of their own share one neutral. */
const GROUPS = [
  { id: "own", label: "Your site", color: "var(--accent)", kinds: ["own"] },
  { id: "competitor", label: "Competitors", color: "var(--red)", kinds: ["competitor"] },
  { id: "directory", label: "Directories", color: "var(--amber)", kinds: ["directory"] },
  { id: "review", label: "Review sites", color: "var(--green)", kinds: ["review"] },
  {
    id: "other",
    label: "Portals, news, forums and other",
    color: "var(--text-muted)",
    kinds: ["portal", "news", "developer", "forum", "other"],
  },
] as const;

const groupOf = (kind: string | null) =>
  GROUPS.find((g) => (g.kinds as readonly string[]).includes(kind ?? "")) ?? GROUPS[4];

const KIND_LABEL: Record<string, string> = {
  own: "your site",
  competitor: "competitor",
  directory: "directory",
  review: "review site",
  portal: "portal",
  news: "news",
  developer: "developer",
  forum: "forum",
  other: "other",
};

// Layout space; rendered as percentages so labels keep their pixel size at any width.
const SPACE_W = 200;
const SPACE_H = 100;

/** Squarified treemap layout (Bruls, Huizing, van Wijk): rows of boxes kept as close to square as possible. */
function squarify<T extends { area: number }>(items: T[], space: Box): (T & Box)[] {
  const out: (T & Box)[] = [];
  const r = { ...space };
  const worst = (row: T[], side: number) => {
    const s = row.reduce((a, b) => a + b.area, 0);
    const max = Math.max(...row.map((x) => x.area));
    const min = Math.min(...row.map((x) => x.area));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const place = (row: T[]) => {
    const s = row.reduce((a, b) => a + b.area, 0);
    if (r.w >= r.h) {
      const colW = s / r.h;
      let y = r.y;
      for (const it of row) {
        const h = it.area / colW;
        out.push({ ...it, x: r.x, y, w: colW, h });
        y += h;
      }
      r.x += colW;
      r.w -= colW;
    } else {
      const rowH = s / r.w;
      let x = r.x;
      for (const it of row) {
        const w = it.area / rowH;
        out.push({ ...it, x, y: r.y, w, h: rowH });
        x += w;
      }
      r.y += rowH;
      r.h -= rowH;
    }
  };
  let row: T[] = [];
  for (const it of items) {
    const side = Math.min(r.w, r.h);
    if (!row.length || worst([...row, it], side) <= worst(row, side)) row.push(it);
    else {
      place(row);
      row = [it];
    }
  }
  if (row.length) place(row);
  return out;
}

const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(3)}%`;

/** Treemap of the sources AI assistants cite, sized by times cited and coloured by kind, with a table fallback. */
export function SourceTreemap({ rows }: { rows: SourceRow[] }) {
  const data = rows.filter((r) => r.timesCited > 0).sort((a, b) => b.timesCited - a.timesCited);
  if (!data.length) {
    return (
      <p className="rounded-[8px] border border-dashed border-line-strong p-4 text-[13px] text-muted">
        No cited sources yet. Oracle maps which sites AI assistants quote once it has real answers.
      </p>
    );
  }
  const total = data.reduce((s, r) => s + r.timesCited, 0);
  const boxes = squarify(
    data.map((r) => ({ ...r, area: (r.timesCited / total) * SPACE_W * SPACE_H })),
    { x: 0, y: 0, w: SPACE_W, h: SPACE_H },
  );
  const used = GROUPS.filter((g) => data.some((r) => groupOf(r.kind).id === g.id));

  return (
    <div className="flex flex-col gap-3">
      <svg
        role="img"
        aria-label={`Sources cited by AI assistants: ${data.map((r) => `${r.domain} ${r.timesCited} times`).join(", ")}. A table version follows.`}
        className="block h-[240px] w-full overflow-hidden rounded-[8px]"
      >
        {boxes.map((b) => {
          const g = groupOf(b.kind);
          return (
            <svg
              key={b.domain}
              x={pct(b.x, SPACE_W)}
              y={pct(b.y, SPACE_H)}
              width={pct(b.w, SPACE_W)}
              height={pct(b.h, SPACE_H)}
            >
              <title>{`${b.domain}, ${KIND_LABEL[b.kind ?? "other"] ?? b.kind}, cited ${b.timesCited} times`}</title>
              <rect width="100%" height="100%" fill={g.color} fillOpacity={0.16} />
              <rect width="100%" height="3" fill={g.color} />
              <rect width="100%" height="100%" fill="none" stroke="var(--bg)" strokeWidth={4} />
              <text x={10} y={24} fill="var(--text)" fontSize={13} fontWeight={500}>
                {b.domain}
              </text>
              <text x={10} y={42} fill="var(--text-muted)" fontSize={12} className="tabular">
                {b.timesCited}x, {KIND_LABEL[b.kind ?? "other"] ?? b.kind}
              </text>
            </svg>
          );
        })}
      </svg>
      <ul aria-label="Colour key" className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-muted">
        {used.map((g) => (
          <li key={g.id} className="inline-flex items-center gap-1.5">
            <svg aria-hidden width="10" height="10">
              <rect width="10" height="10" rx="2" fill={g.color} />
            </svg>
            {g.label}
          </li>
        ))}
      </ul>
      <details className="text-[13px]">
        <summary className="touch-target inline-flex h-6 cursor-pointer items-center text-muted hover:text-fg">
          Show sources as a table
        </summary>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">Sources cited by AI assistants</caption>
          <thead className="text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="py-1.5 pr-3 font-medium">
                Source
              </th>
              <th scope="col" className="py-1.5 pr-3 font-medium">
                Kind
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Times cited
              </th>
            </tr>
          </thead>
          <tbody className="tabular">
            {data.map((r) => (
              <tr key={r.domain} className="border-b border-line last:border-0">
                <th scope="row" className="py-1.5 pr-3 font-mono text-[12px] font-normal">
                  {r.domain}
                </th>
                <td className="py-1.5 pr-3">{KIND_LABEL[r.kind ?? "other"] ?? r.kind}</td>
                <td className="py-1.5 text-right font-mono">{r.timesCited}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
