import { Link2, MessageSquareQuote } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { HighlightedAnswer } from "./highlighted-answer";
import { ASSISTANT_LABEL, INTENT_LABEL, type AnswerCellData, type Assistant, type PromptRow } from "./labels";

const EXCERPT = 320;
const ordinal = (n: number) => {
  const s =
    n % 100 >= 11 && n % 100 <= 13
      ? "th"
      : (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th");
  return `${n}${s}`;
};

interface Names {
  brand: string[];
  competitors: string[];
  clientDomain: string;
}

function excerpt(text: string): { short: string; cut: boolean } {
  if (text.length <= EXCERPT) return { short: text, cut: false };
  const at = text.lastIndexOf(" ", EXCERPT);
  return { short: `${text.slice(0, at > 200 ? at : EXCERPT).trimEnd()}...`, cut: true };
}

function Mention({ a }: { a: AnswerCellData }) {
  if (!a.mentioned) return <span className="text-[12px] text-muted">Not named</span>;
  return (
    <span className="text-[12px] font-medium text-ok">
      {a.position ? `Named ${ordinal(a.position)}` : "Named"}
    </span>
  );
}

function SampleTag() {
  return (
    <span
      title="Made up for the demo. Oracle has not asked this assistant for real yet."
      className="inline-flex h-5 items-center rounded-full border border-warn/50 px-2 text-[12px] text-warn"
    >
      Sample answer
    </span>
  );
}

function Citations({ domains, clientDomain }: { domains: string[]; clientDomain: string }) {
  if (!domains.length) return <p className="text-[12px] text-muted">No sources cited</p>;
  return (
    <ul aria-label="Sources cited" className="flex flex-wrap gap-1.5">
      {domains.map((d) => {
        const own = d === clientDomain || d.endsWith(`.${clientDomain}`);
        return (
          <li
            key={d}
            className={cn(
              "inline-flex h-6 max-w-full items-center gap-1 rounded-full border px-2 font-mono text-[12px]",
              own ? "border-accent/60 text-accent" : "border-line text-muted",
            )}
          >
            <Link2 aria-hidden className="size-3 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{d}</span>
            {own ? <span className="font-sans font-medium">(your site)</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

function AnswerCell({ a, names }: { a: AnswerCellData | undefined; names: Names }) {
  if (!a) return <p className="text-[13px] text-muted">Not asked yet</p>;
  const { short, cut } = excerpt(a.text);
  const body = (t: string) => (
    <HighlightedAnswer text={t} brand={names.brand} competitors={names.competitors} />
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Mention a={a} />
        {a.isMock ? <SampleTag /> : null}
      </div>
      {a.text ? (
        cut ? (
          <div className="group/answer flex flex-col gap-1 text-[13px] leading-5">
            <p className="group-has-[details[open]]/answer:hidden">{body(short)}</p>
            <details>
              <summary className="touch-target inline-flex h-6 cursor-pointer list-none items-center text-[12px] font-medium text-muted underline underline-offset-4 hover:text-fg [&::-webkit-details-marker]:hidden">
                <span className="group-has-[details[open]]/answer:hidden">Read the full answer</span>
                <span className="hidden group-has-[details[open]]/answer:inline">Show less</span>
              </summary>
              <p className="mt-1">{body(a.text)}</p>
            </details>
          </div>
        ) : (
          <p className="text-[13px] leading-5">{body(a.text)}</p>
        )
      ) : (
        <p className="text-[13px] text-muted">The answer text was not stored.</p>
      )}
      <Citations domains={a.citedDomains} clientDomain={names.clientDomain} />
    </div>
  );
}

function PromptHead({ p }: { p: PromptRow }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[14px] font-medium text-balance">
        <MessageSquareQuote
          aria-hidden
          className="mr-1.5 inline size-4 align-[-3px] text-muted"
          strokeWidth={1.75}
        />
        {p.text}
      </p>
      <p className="flex flex-wrap gap-1.5 text-[12px] text-muted">
        <span className="inline-flex h-5 items-center rounded-full border border-line px-2">
          {INTENT_LABEL[p.intent] ?? p.intent}
        </span>
        {p.isBrand ? (
          <span
            title="Questions that name the brand do not count towards share of voice."
            className="inline-flex h-5 items-center rounded-full border border-line px-2"
          >
            Names your brand
          </span>
        ) : null}
      </p>
    </div>
  );
}

/** Rows per prompt, columns per assistant. Becomes stacked cards per prompt on small screens. */
export function AnswerGrid({
  rows,
  assistants,
  names,
}: {
  rows: PromptRow[];
  assistants: Assistant[];
  names: Names;
}) {
  return (
    <>
      <div
        role="region"
        aria-label="Answers by assistant"
        tabIndex={0}
        className="hidden overflow-x-auto rounded-[10px] border border-line bg-surface md:block"
      >
        <table className="w-full min-w-max table-fixed border-collapse text-left">
          <caption className="sr-only">Latest answer from each AI assistant, one row per question</caption>
          <colgroup>
            <col className="w-[240px]" />
            {assistants.map((a) => (
              <col key={a} className="w-[320px]" />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="px-4 py-3 text-[13px] font-medium text-muted">
                Question
              </th>
              {assistants.map((a) => (
                <th key={a} scope="col" className="px-4 py-3 text-[13px] font-semibold">
                  {ASSISTANT_LABEL[a]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((p) => (
              <tr key={p.id} className="align-top">
                <th scope="row" className="px-4 py-4 font-normal">
                  <PromptHead p={p} />
                </th>
                {assistants.map((a) => (
                  <td key={a} className="border-l border-line px-4 py-4">
                    <AnswerCell a={p.answers[a]} names={names} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ol className="flex flex-col gap-3 md:hidden">
        {rows.map((p) => (
          <li key={p.id} className="rounded-[10px] border border-line bg-surface p-4">
            <PromptHead p={p} />
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {assistants.map((a) => (
                <li key={a} className="flex flex-col gap-2 py-3 last:pb-0">
                  <h3 className="text-[13px] font-semibold">{ASSISTANT_LABEL[a]}</h3>
                  <AnswerCell a={p.answers[a]} names={names} />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </>
  );
}
