import { BeforeAfter } from "@/components/before-after";
import { ProofTag } from "@/components/scan/proof-tag";
import { cn } from "@/components/ui/cn";
import type { FixMetrics } from "./types";

type MetricKey = "botWords" | "lighthousePerf" | "schemaErrors" | "lcpMs";

const METRICS: { key: MetricKey; label: string; better: "up" | "down"; format: (n: number) => string }[] = [
  { key: "botWords", label: "Words bots can read", better: "up", format: (n) => n.toLocaleString("en-GB") },
  { key: "lighthousePerf", label: "Speed score", better: "up", format: (n) => `${n} of 100` },
  {
    key: "lcpMs",
    label: "Main content shows in",
    better: "down",
    format: (n) => `${(n / 1000).toFixed(1)} s`,
  },
  { key: "schemaErrors", label: "Schema errors", better: "down", format: (n) => String(n) },
];

const has = (m: FixMetrics) => METRICS.some((x) => typeof m[x.key] === "number");

function Delta({ before, after, better }: { before?: number; after?: number; better: "up" | "down" }) {
  if (typeof before !== "number" || typeof after !== "number" || before === after) return null;
  const improved = better === "up" ? after > before : after < before;
  return (
    <span className={cn("text-[12px]", improved ? "text-ok" : "text-bad")}>
      {improved ? "better" : "worse"}
    </span>
  );
}

function MetricsTable({ before, after }: { before: FixMetrics; after: FixMetrics }) {
  const afterMeasured = has(after);
  return (
    <table className="w-full text-left text-[13px]">
      <caption className="sr-only">Before and after measurements</caption>
      <thead className="text-muted">
        <tr className="border-b border-line">
          <th scope="col" className="py-1.5 pr-3 font-medium">
            Measure
          </th>
          <th scope="col" className="py-1.5 pr-3 font-medium">
            Live site
          </th>
          <th scope="col" className="py-1.5 font-medium">
            Preview
          </th>
        </tr>
      </thead>
      <tbody className="tabular">
        {METRICS.filter((m) => typeof before[m.key] === "number" || typeof after[m.key] === "number").map(
          (m) => {
            const b = before[m.key];
            const a = after[m.key];
            return (
              <tr key={m.key} className="border-b border-line last:border-0">
                <th scope="row" className="py-1.5 pr-3 font-normal">
                  {m.label}
                </th>
                <td className="py-1.5 pr-3 font-mono">
                  {typeof b === "number" ? m.format(b) : "Not measured"}
                </td>
                <td className="py-1.5 font-mono">
                  {typeof a === "number" ? (
                    <span className="inline-flex items-center gap-2">
                      {m.format(a)} <Delta before={b} after={a} better={m.better} />
                    </span>
                  ) : (
                    <span className="font-sans text-muted">
                      {afterMeasured ? "Not measured" : "Not measured yet"}
                    </span>
                  )}
                </td>
              </tr>
            );
          },
        )}
      </tbody>
    </table>
  );
}

/**
 * Values sit first, at the same spot in both panes, so dragging the slider swaps them in place.
 * The preview pane colours each value by whether it got better or worse than the live site.
 */
function MetricsPane({ metrics, compare }: { metrics: FixMetrics; compare?: FixMetrics }) {
  return (
    <dl className="grid gap-2">
      {METRICS.filter((m) => typeof metrics[m.key] === "number").map((m) => {
        const value = metrics[m.key] as number;
        const was = compare?.[m.key];
        const change =
          typeof was !== "number" || was === value
            ? null
            : (m.better === "up" ? value > was : value < was)
              ? "better"
              : "worse";
        return (
          <div key={m.key} className="flex items-baseline gap-3">
            <dt className="min-w-0 truncate text-muted">{m.label}</dt>
            <dd
              className={cn(
                "tabular order-first w-24 shrink-0 font-mono text-[16px]",
                change === "better" && "text-ok",
                change === "worse" && "text-bad",
              )}
            >
              {m.format(value)}
              {change ? <span className="sr-only"> ({change})</span> : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * Before and after for one fix: screenshot slider when both screenshots exist, a metrics slider when both
 * sides were measured, otherwise the plain table (the preview side may not be measured yet).
 */
export function FixMetricsView({
  before,
  after,
  title,
}: {
  before: FixMetrics;
  after: FixMetrics;
  title: string;
}) {
  if (!has(before) && !has(after) && !(before.screenshot && after.screenshot)) {
    return <p className="text-[13px] text-muted">Judge has not measured this change yet.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 className="text-[13px] font-medium">Before and after</h3>
        <ProofTag verified />
      </div>
      {before.screenshot && after.screenshot ? (
        <>
          <BeforeAfter
            label={`Compare the live site and the preview for: ${title}`}
            beforeLabel="Live site"
            afterLabel="Preview"
            aspect="16 / 10"
            before={{ kind: "image", src: before.screenshot, alt: `Live site before: ${title}` }}
            after={{ kind: "image", src: after.screenshot, alt: `Preview after: ${title}` }}
          />
          <MetricsTable before={before} after={after} />
        </>
      ) : has(before) && has(after) ? (
        <BeforeAfter
          label={`Compare measurements before and after: ${title}`}
          beforeLabel="Live site"
          afterLabel="Preview"
          before={{ kind: "text", content: <MetricsPane metrics={before} /> }}
          after={{ kind: "text", content: <MetricsPane metrics={after} compare={before} /> }}
        />
      ) : (
        <MetricsTable before={before} after={after} />
      )}
    </div>
  );
}
