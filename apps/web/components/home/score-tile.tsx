import type { ScoreMeta } from "@autopilot/core";
import { ArrowDownRight, ArrowUpRight, FileSearch, KeyRound, Minus, PlugZap, ScanSearch } from "lucide-react";
import { Sparkline } from "@/components/sparkline";
import { ProofTag } from "@/components/scan/proof-tag";
import { cn } from "@/components/ui/cn";
import { shortDate } from "@/components/issues/meta";
import { formatDelta, formatScore } from "./score-format";
import { ScoreNumber } from "./score-number";
import { TrendChart } from "./trend-chart";

export interface ScoreTileData {
  meta: ScoreMeta;
  value: number | null;
  /** Daily values for the last 30 days, oldest first. */
  series: { date: string; value: number }[];
  baseline: { value: number; date: string } | null;
  /** The latest measurement is the baseline itself. */
  atBaseline: boolean;
  verified: boolean;
  /** What is missing and what unlocks it, when there is no value. */
  unlock: { text: string; icon: "key" | "plug" | "scan" | "facts" } | null;
}

const UNLOCK_ICON = { key: KeyRound, plug: PlugZap, scan: ScanSearch, facts: FileSearch } as const;

function Delta({ tile, compact }: { tile: ScoreTileData; compact?: boolean }) {
  const { meta, value, baseline } = tile;
  if (value === null) return null;
  if (!baseline) {
    return <p className="text-[12px] text-muted">No starting point recorded yet</p>;
  }
  if (tile.atBaseline) {
    return (
      <p className="text-[12px] text-muted">
        Starting point, {shortDate(baseline.date)}. Change shows after the next scan.
      </p>
    );
  }
  const diff = value - baseline.value;
  const flat =
    Math.abs(diff) < 1e-9 || formatScore(meta.unit, value) === formatScore(meta.unit, baseline.value);
  if (flat) {
    return (
      <p className="inline-flex items-center gap-1 text-[12px] text-muted">
        <Minus aria-hidden className="size-3.5" />
        {compact ? `Same as ${shortDate(baseline.date)}` : `Same as the starting point on ${shortDate(baseline.date)}`}
      </p>
    );
  }
  const better = diff > 0 === meta.higherIsBetter;
  const Arrow = diff > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <p
      className={cn(
        "inline-flex flex-wrap items-center gap-x-1 text-[12px]",
        better ? "text-ok" : "text-bad",
      )}
    >
      <Arrow aria-hidden className="size-3.5" strokeWidth={2} />
      <span className="tabular font-medium">
        <span className="sr-only">{diff > 0 ? "Up" : "Down"} </span>
        {formatDelta(meta.unit, diff)}
        <span className="sr-only">, {better ? "better" : "worse"}</span>
      </span>
      <span className="text-muted">
        {/* Dated even when short, because a comparison with no date tells nobody what it is against. */}
        {compact ? `vs ${shortDate(baseline.date)}` : `since the starting point on ${shortDate(baseline.date)}`}
      </span>
    </p>
  );
}

function Unlock({ tile }: { tile: ScoreTileData }) {
  if (!tile.unlock) return null;
  const Icon = UNLOCK_ICON[tile.unlock.icon];
  return (
    <p className="flex items-start gap-2 text-[13px]">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.75} />
      <span>{tile.unlock.text}</span>
    </p>
  );
}

/** Big tile for the two scores Autopilot moves most directly. */
export function HeroScore({ tile }: { tile: ScoreTileData }) {
  const { meta, value } = tile;
  return (
    <article
      aria-labelledby={`score-${meta.key}`}
      className="flex min-w-0 flex-col gap-4 rounded-[10px] border border-line bg-surface p-5"
    >
      <div className="flex items-start gap-2">
        <h3 id={`score-${meta.key}`} className="text-[14px] leading-6 font-medium">
          {meta.label}
        </h3>
        {value !== null ? <ProofTag verified={tile.verified} className="ml-auto" /> : null}
      </div>
      {value !== null ? (
        <div className="flex flex-col gap-1">
          <ScoreNumber unit={meta.unit} value={value} className="text-[48px] leading-[56px] font-semibold" />
          <Delta tile={tile} />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-[24px] leading-8 font-semibold text-muted">Not measured yet</p>
          <Unlock tile={tile} />
        </div>
      )}
      <p className="text-[13px] text-muted">{meta.plain}.</p>
      <TrendChart
        points={tile.series}
        baseline={tile.baseline?.value ?? null}
        label={`${meta.label} over the last ${tile.series.length} measurements, dashed line is the starting point`}
      />
    </article>
  );
}

/** One cell of the denser strip under the hero tiles. */
export function CompactScore({ tile, className }: { tile: ScoreTileData; className?: string }) {
  const { meta, value } = tile;
  return (
    <article
      aria-labelledby={`score-${meta.key}`}
      className={cn("flex min-w-0 flex-col gap-2 bg-surface p-4", className)}
    >
      <div className="flex items-start gap-2">
        <h3 id={`score-${meta.key}`} className="text-[13px] leading-6 font-medium">
          {meta.label}
        </h3>
        {value !== null ? <ProofTag verified={tile.verified} className="ml-auto" /> : null}
      </div>
      {value !== null ? (
        <>
          <div className="flex items-end justify-between gap-3">
            <ScoreNumber unit={meta.unit} value={value} className="text-[32px] leading-10 font-semibold" />
            {tile.series.length >= 2 ? (
              <Sparkline
                values={tile.series.map((p) => p.value)}
                label={`${meta.label}, last ${tile.series.length} measurements`}
                width={72}
                height={24}
                className="mb-2 shrink-0"
              />
            ) : null}
          </div>
          <Delta tile={tile} compact />
        </>
      ) : (
        <>
          <p className="text-[16px] leading-10 font-medium text-muted">Not measured yet</p>
          <Unlock tile={tile} />
        </>
      )}
      <p className="mt-auto pt-1 text-[12px] text-muted">{meta.plain}.</p>
    </article>
  );
}
