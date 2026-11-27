import type { Metadata } from "next";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { aiShareOfVoice, citationShare } from "@autopilot/core";
import { AnswerFilters } from "@/components/ai-answers/answer-filters";
import { AnswerGrid } from "@/components/ai-answers/answer-grid";
import {
  ASSISTANT_LABEL,
  ASSISTANTS,
  INTENTS,
  type AnswerCellData,
  type Assistant,
  type Intent,
  type PromptRow,
} from "@/components/ai-answers/labels";
import { SourceTreemap } from "@/components/ai-answers/source-treemap";
import { SovChart, type SovPoint } from "@/components/ai-answers/sov-chart";
import { ProofTag } from "@/components/scan/proof-tag";
import { requireSite } from "@/lib/auth";
import { domainOf } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "AI answers" };

const WEEKS = 12;

interface RunRow {
  prompt_id: string;
  assistant: Assistant;
  answer_text: string | null;
  mentioned: boolean;
  position: number | null;
  competitors: string[] | null;
  cited_urls: string[] | null;
  is_mock: boolean;
  run_at: string;
}

/** Monday of the run's week, YYYY-MM-DD in UTC. */
function weekOf(iso: string): string {
  const d = new Date(iso);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back))
    .toISOString()
    .slice(0, 10);
}

function SampleNote({ all }: { all: boolean }) {
  return (
    <span
      title="Made up for the demo. Oracle has not asked the assistants for real yet."
      className="inline-flex h-6 shrink-0 items-center rounded-full border border-warn/50 px-2 text-[12px] text-warn"
    >
      {all ? "Sample answers" : "Includes sample answers"}
    </span>
  );
}

function Stat({
  label,
  value,
  detail,
  tag,
}: {
  label: string;
  value: number | null;
  detail: string;
  tag: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-medium">{label}</h2>
        {tag}
      </div>
      <p className="tabular text-[32px] leading-10 font-semibold">
        {value == null ? <span className="text-[20px] text-muted">No data yet</span> : `${value}%`}
      </p>
      <p className="text-[13px] text-muted">{detail}</p>
    </div>
  );
}

export default async function AiAnswersPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; siteId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ org, siteId }, query] = await Promise.all([params, searchParams]);
  const ctx = await requireSite(org, siteId);
  const sb = await supabaseServer();
  const basePath = `/${org}/sites/${siteId}`;
  const since = new Date(Date.now() - WEEKS * 7 * 86_400_000).toISOString();

  const [
    { data: promptData },
    { data: runData },
    { data: sourceData },
    { data: competitorData },
    { data: brandFact },
  ] = await Promise.all([
    sb.from("prompts").select("id, text, intent, is_brand").eq("site_id", siteId).order("created_at"),
    sb
      .from("ai_runs")
      .select(
        "prompt_id, assistant, answer_text, mentioned, position, competitors, cited_urls, is_mock, run_at",
      )
      .eq("site_id", siteId)
      .gte("run_at", since)
      .order("run_at", { ascending: false })
      .limit(5000),
    sb.from("source_map").select("domain, times_cited, kind").eq("site_id", siteId),
    sb.from("competitors").select("name").eq("site_id", siteId),
    sb.from("facts").select("value").eq("site_id", siteId).eq("key", "brand_name").maybeSingle(),
  ]);

  const runs = (runData ?? []) as RunRow[];
  const header = (
    <div>
      <h1 className="text-[24px] leading-8 font-semibold">AI answers</h1>
      <p className="max-w-[72ch] text-[14px] text-muted">
        What ChatGPT, Claude and the other assistants say when people ask the questions your buyers ask.
        Oracle asks the same questions every week and notes who gets named and which sites get quoted.
      </p>
    </div>
  );

  if (!runs.length) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <div className="flex max-w-[640px] items-start gap-3 rounded-[10px] border border-dashed border-line-strong p-6">
          <KeyRound aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" strokeWidth={1.75} />
          <div className="flex flex-col gap-2 text-[14px]">
            <p className="font-medium">
              Oracle has not asked the AI assistants yet. It needs an AI assistant key.
            </p>
            <p className="text-muted">
              With a key, Oracle asks{" "}
              {promptData?.length ? `your ${promptData.length} questions` : "your buyers' questions"} every
              week and this page shows each answer, who gets named and which sites get quoted.
            </p>
            <Link
              href={`${basePath}/connections`}
              className="touch-target inline-flex h-6 w-fit items-center font-medium text-accent underline-offset-4 hover:underline"
            >
              Add an AI assistant key
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const pick = (k: string) => (typeof query[k] === "string" ? (query[k] as string) : "");
  const assistantFilter = (ASSISTANTS as readonly string[]).includes(pick("assistant"))
    ? (pick("assistant") as Assistant)
    : null;
  const intentFilter = (INTENTS as readonly string[]).includes(pick("intent"))
    ? (pick("intent") as Intent)
    : null;

  const prompts = (promptData ?? []) as { id: string; text: string; intent: Intent; is_brand: boolean }[];
  const isBrand = new Map(prompts.map((p) => [p.id, p.is_brand]));
  const shownPrompts = prompts.filter((p) => !intentFilter || p.intent === intentFilter);
  const shownIds = new Set(shownPrompts.map((p) => p.id));
  const shownRuns = runs.filter(
    (r) => shownIds.has(r.prompt_id) && (!assistantFilter || r.assistant === assistantFilter),
  );

  const asked = ASSISTANTS.filter((a) => runs.some((r) => r.assistant === a));
  const columns = assistantFilter ? [assistantFilter] : asked;
  const notAsked = ASSISTANTS.filter((a) => !asked.includes(a));

  // Latest answer per question and assistant (runs arrive newest first).
  const latest = new Map<string, RunRow>();
  for (const r of shownRuns) {
    const key = `${r.prompt_id}:${r.assistant}`;
    if (!latest.has(key)) latest.set(key, r);
  }
  const rows: PromptRow[] = shownPrompts.map((p) => {
    const answers: PromptRow["answers"] = {};
    for (const a of columns) {
      const r = latest.get(`${p.id}:${a}`);
      if (!r) continue;
      const cell: AnswerCellData = {
        assistant: a,
        text: (r.is_mock ? (r.answer_text ?? "").replace(/^sample answer:\s*/i, "") : r.answer_text) ?? "",
        mentioned: r.mentioned,
        position: r.position,
        citedDomains: [...new Set((r.cited_urls ?? []).map(domainOf).filter(Boolean))],
        isMock: r.is_mock,
        runAt: r.run_at,
      };
      answers[a] = cell;
    }
    return { id: p.id, text: p.text, intent: p.intent, isBrand: p.is_brand, answers };
  });

  const latestRuns = [...latest.values()];
  const sovNow = aiShareOfVoice(
    latestRuns.map((r) => ({ isBrand: isBrand.get(r.prompt_id) ?? false, mentioned: r.mentioned })),
  );
  const nonBrandLatest = latestRuns.filter((r) => !isBrand.get(r.prompt_id));
  const citeNow = citationShare(
    latestRuns.map((r) => ({ citedUrls: r.cited_urls ?? [] })),
    ctx.site.domain,
  );
  const withCitations = latestRuns.filter((r) => (r.cited_urls ?? []).length > 0);
  const citingUs = withCitations.filter((r) =>
    (r.cited_urls ?? []).some((u) => {
      const d = domainOf(u);
      return d === ctx.site.domain || d.endsWith(`.${ctx.site.domain}`);
    }),
  );

  const byWeek = new Map<string, RunRow[]>();
  for (const r of shownRuns) {
    const w = weekOf(r.run_at);
    byWeek.set(w, [...(byWeek.get(w) ?? []), r]);
  }
  const trend: SovPoint[] = [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([week, list]) => {
      const value = aiShareOfVoice(
        list.map((r) => ({ isBrand: isBrand.get(r.prompt_id) ?? false, mentioned: r.mentioned })),
      );
      return value == null
        ? []
        : [{ week, value, answers: list.filter((r) => !isBrand.get(r.prompt_id)).length }];
    });

  const mockCount = shownRuns.filter((r) => r.is_mock).length;
  const tag = mockCount ? <SampleNote all={mockCount === shownRuns.length} /> : <ProofTag verified />;

  const brandName = typeof brandFact?.value === "string" ? brandFact.value : null;
  const brand = [brandName, ctx.site.name !== ctx.site.domain ? ctx.site.name : null].filter(
    (x): x is string => !!x,
  );
  const competitors = [
    ...new Set([
      ...(competitorData ?? []).map((c) => c.name as string),
      ...runs.flatMap((r) => r.competitors ?? []),
    ]),
  ].filter((c) => !brand.some((b) => b.toLowerCase() === c.toLowerCase()));

  const sources = (sourceData ?? []).map((s) => ({
    domain: s.domain as string,
    timesCited: s.times_cited as number,
    kind: s.kind as string | null,
  }));
  const lastRun = runs[0]!.run_at;

  return (
    <div className="flex flex-col gap-6">
      {header}

      <div className="grid gap-3 sm:grid-cols-2">
        <Stat
          label="Share of voice"
          value={sovNow}
          tag={tag}
          detail={
            nonBrandLatest.length
              ? `Named in ${nonBrandLatest.filter((r) => r.mentioned).length} of ${nonBrandLatest.length} latest answers to questions that do not name ${brandName ?? "you"}.`
              : "Counts only questions that do not name the brand; none match these filters."
          }
        />
        <Stat
          label="Citation share"
          value={citeNow}
          tag={tag}
          detail={
            withCitations.length
              ? `Your pages are quoted in ${citingUs.length} of ${withCitations.length} latest answers that quote any source.`
              : "None of the latest answers quote a source."
          }
        />
      </div>

      <section aria-labelledby="gallery-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="gallery-heading" className="text-[16px] font-semibold">
              Latest answers
            </h2>
            <p className="text-[13px] text-muted">
              Last asked{" "}
              {new Date(lastRun).toLocaleDateString("en-GB", {
                day: "numeric",
                month: "long",
                timeZone: "UTC",
              })}
              . Your brand is <mark className="bg-transparent font-medium text-accent">highlighted</mark>,
              competitors are{" "}
              <span className="underline decoration-muted underline-offset-[3px]">underlined</span>.
            </p>
          </div>
          <AnswerFilters asked={asked} />
        </div>
        {notAsked.length && !assistantFilter ? (
          <p className="text-[13px] text-muted">
            Not asked yet: {notAsked.map((a) => ASSISTANT_LABEL[a]).join(", ")}. Each needs its own key or
            search connection.
          </p>
        ) : null}
        {rows.length && columns.length ? (
          <AnswerGrid
            rows={rows}
            assistants={columns}
            names={{ brand, competitors, clientDomain: ctx.site.domain }}
          />
        ) : (
          <div className="rounded-[10px] border border-dashed border-line-strong p-6 text-[14px]">
            <p>
              {assistantFilter && !asked.includes(assistantFilter)
                ? `Oracle has not asked ${ASSISTANT_LABEL[assistantFilter]} yet. It needs its own key.`
                : "No questions match these filters."}
            </p>
            <Link
              href={`${basePath}/ai-answers`}
              className="touch-target mt-2 inline-flex h-6 items-center font-medium text-accent underline-offset-4 hover:underline"
            >
              Clear filters
            </Link>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section
          aria-labelledby="trend-heading"
          className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 id="trend-heading" className="text-[16px] font-semibold">
              Share of voice by week
            </h2>
            {tag}
          </div>
          <SovChart points={trend} />
        </section>
        <section
          aria-labelledby="sources-heading"
          className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="sources-heading" className="text-[16px] font-semibold">
                Sources the assistants quote
              </h2>
              <p className="text-[13px] text-muted">
                Bigger boxes are quoted more often. Getting onto these sites is how a brand gets into AI
                answers.
              </p>
            </div>
            {runs.every((r) => r.is_mock) ? <SampleNote all /> : <ProofTag verified />}
          </div>
          <SourceTreemap rows={sources} />
        </section>
      </div>
    </div>
  );
}
