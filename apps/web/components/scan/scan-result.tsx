import Link from "next/link";
import { ArrowRight, ChevronDown } from "lucide-react";
import type { BotKey, FreeScanResult, ScanIssue } from "@autopilot/core";
import { cn } from "@/components/ui/cn";
import { CountUp } from "./count-up";
import { IssueCard } from "./issue-card";
import { LeadForm } from "./lead-form";
import { ProofTag } from "./proof-tag";

const TABLE_BOTS: { key: BotKey; label: string }[] = [
  { key: "googlebot", label: "Googlebot words" },
  { key: "gptbot", label: "GPTBot words" },
];

const STACK_NAMES: Record<string, string> = {
  nextjs: "Next.js",
  wordpress: "WordPress",
  webflow: "Webflow",
  squarespace: "Squarespace",
  base44: "Base44",
  cloudflare: "Cloudflare",
};
const STACK_FIELDS = [
  ["framework", "framework"],
  ["cms", "CMS"],
  ["builder", "site builder"],
  ["host", "host"],
  ["cdn", "CDN"],
  ["database", "database"],
] as const;

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

const issueKey = (i: ScanIssue) => `${i.ruleId}|${i.pageUrl ?? ""}|${i.titlePlain}`;

function ScoreTile({
  label,
  value,
  verified,
  sentence,
  testId,
}: {
  label: string;
  value: number | null;
  verified: boolean;
  sentence: string;
  testId: string;
}) {
  return (
    <section
      data-score={testId}
      className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-[14px] font-medium">{label}</h2>
        <ProofTag verified={verified} />
      </div>
      {value == null ? (
        <p className="text-[32px] leading-10 font-semibold text-muted">Not measured</p>
      ) : (
        <p className="flex items-baseline gap-1">
          <CountUp value={value} className="text-[72px] leading-none font-semibold" />
          <span className="tabular text-[20px] text-muted">/100</span>
        </p>
      )}
      <p className="text-[14px] text-muted">{sentence}</p>
    </section>
  );
}

/** The free scan result (FreeScanResult): scores, bot view, issues, AI answer, stack and the next step. */
export function ScanResult({ scanId, result }: { scanId: string; result: FreeScanResult }) {
  const { scores, botView, issues, topIssues, stack, ai } = result;
  const shown = new Set(topIssues.map(issueKey));
  const rest = issues.filter((i) => !shown.has(issueKey(i)));
  const br = scores.botReadability;
  const stackParts = STACK_FIELDS.flatMap(([field, label]) => {
    const v = stack[field];
    return v ? [`${STACK_NAMES[v] ?? v.charAt(0).toUpperCase() + v.slice(1)} (${label})`] : [];
  });

  return (
    <div className="flex flex-col gap-10">
      <div className="grid gap-3 md:grid-cols-2">
        <ScoreTile
          testId="bot_readability"
          label="Bot Readability"
          value={br == null ? null : Math.round(br)}
          verified={false}
          sentence={
            br == null
              ? "We could not compare what people and bots see on your key pages."
              : br >= 90
                ? "Bots that do not run JavaScript can read almost everything people see on your key pages."
                : `Bots that do not run JavaScript read about ${Math.round(br)}% of the words people see on your key pages.`
          }
        />
        <ScoreTile
          testId="site_health"
          label="Site Health"
          value={scores.siteHealth == null ? null : Math.round(scores.siteHealth)}
          verified
          sentence={
            scores.rulesTested
              ? `Your site passed ${scores.rulesPassed} of the ${scores.rulesTested} checks we could run on ${result.pagesScanned} pages.`
              : "We could not run our checks on the pages we found."
          }
        />
      </div>

      <section aria-labelledby="bots-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="bots-heading" className="text-[20px] leading-7 font-semibold">
              What bots see
            </h2>
            <p className="text-[14px] text-muted">
              Words on each key page for a person in a browser, and for each bot fetching the same page.
            </p>
          </div>
          <ProofTag verified />
        </div>
        {botView.length ? (
          <div
            tabIndex={0}
            role="region"
            aria-label="What bots see, page by page"
            className="overflow-x-auto rounded-[10px] border border-line"
          >
            <table className="w-full min-w-[520px] text-left text-[14px]">
              <thead className="bg-surface text-[13px] text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Page
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    People words
                  </th>
                  {TABLE_BOTS.map((b) => (
                    <th key={b.key} scope="col" className="px-4 py-2.5 text-right font-medium">
                      {b.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {botView.map((row) => (
                  <tr key={row.url} className="border-t border-line">
                    <th
                      scope="row"
                      className="max-w-[280px] truncate px-4 py-2.5 font-mono text-[13px] font-normal"
                    >
                      <span title={row.url}>{pathOf(row.url)}</span>
                    </th>
                    <td className="tabular px-4 py-2.5 text-right">{row.humanWords.toLocaleString("en")}</td>
                    {TABLE_BOTS.map((b) => {
                      const words = row.bots.find((x) => x.ua === b.key)?.words;
                      const pct =
                        words != null && row.humanWords > 0
                          ? Math.round((words / row.humanWords) * 100)
                          : null;
                      return (
                        <td
                          key={b.key}
                          className={cn(
                            "tabular px-4 py-2.5 text-right",
                            pct != null && pct < 50 && "text-warn",
                          )}
                        >
                          {words == null ? (
                            <span className="text-muted">Not fetched</span>
                          ) : (
                            <>
                              {words.toLocaleString("en")}
                              {pct != null ? (
                                <span className="ml-1.5 text-[12px] text-muted">({pct}%)</span>
                              ) : null}
                            </>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[14px] text-muted">We could not fetch any key pages to compare.</p>
        )}
      </section>

      <section aria-labelledby="issues-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="issues-heading" className="text-[20px] leading-7 font-semibold">
            {issues.length ? `Top ${topIssues.length} of ${issues.length} issues` : "Issues"}
          </h2>
          <p className="text-[14px] text-muted">
            {issues.length
              ? "Most serious first. Each one shows what we saw and where."
              : "We found no problems in the checks we ran."}
          </p>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {topIssues.map((issue) => (
            <IssueCard key={issueKey(issue)} issue={issue} />
          ))}
        </div>
        {rest.length ? (
          <details className="group">
            <summary className="touch-target inline-flex h-11 cursor-pointer list-none items-center gap-2 rounded-[8px] px-1 text-[14px] font-medium hover:text-accent [&::-webkit-details-marker]:hidden">
              <ChevronDown
                aria-hidden
                className="size-4 transition-transform group-open:rotate-180"
                strokeWidth={1.75}
              />
              <span className="group-open:hidden">Show all {issues.length} issues</span>
              <span className="hidden group-open:inline">Hide the other {rest.length} issues</span>
            </summary>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              {rest.map((issue) => (
                <IssueCard key={issueKey(issue)} issue={issue} />
              ))}
            </div>
          </details>
        ) : null}
      </section>

      <section
        aria-labelledby="ai-heading"
        className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="ai-heading" className="text-[20px] leading-7 font-semibold">
            What AI assistants say
          </h2>
          {ai.status === "done" ? <ProofTag verified /> : null}
        </div>
        {ai.status === "done" ? (
          <>
            <p className="text-[14px] text-muted">
              We asked {ai.snippet.assistant}: <span className="text-fg">{ai.snippet.prompt}</span>
            </p>
            <blockquote className="border-l-2 border-line-strong pl-3 text-[14px]">
              {ai.snippet.answerExcerpt}
            </blockquote>
            <p className="text-[14px]">
              {ai.snippet.mentioned
                ? "Your business was mentioned in the answer."
                : "Your business was not mentioned."}
              {ai.snippet.competitors.length ? ` Named instead: ${ai.snippet.competitors.join(", ")}.` : ""}
            </p>
            {ai.snippet.citedUrls.length ? (
              <ul className="flex flex-col gap-0.5 font-mono text-[12px] break-all text-muted">
                {ai.snippet.citedUrls.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="text-[14px] text-muted">{ai.reasonPlain}</p>
        )}
      </section>

      <p className="flex flex-wrap items-center gap-2 text-[14px]">
        <span className="text-muted">Detected stack:</span>
        <span>
          {stackParts.length
            ? stackParts.join(", ")
            : "we could not tell how this site is built from its public pages"}
        </span>
        {stackParts.length ? <ProofTag verified={false} /> : null}
      </p>

      <section
        aria-labelledby="next-heading"
        className="flex flex-col gap-6 rounded-[10px] border border-line-strong bg-surface p-5 md:p-6"
      >
        <div className="flex flex-col gap-3">
          <h2 id="next-heading" className="text-[24px] leading-8 font-semibold">
            Fix these automatically
          </h2>
          <p className="max-w-[60ch] text-[16px] text-muted">
            Connect your site and the agents start fixing what they found. Anything risky waits for your
            approval.
          </p>
          <Link
            href={`/sign-in?next=${encodeURIComponent(`/onboarding?scan=${scanId}`)}`}
            data-variant="primary"
            className="touch-target inline-flex min-h-11 w-fit items-center gap-2 rounded-[8px] bg-accent px-4 py-2 text-[15px] font-medium text-accent-ink hover:brightness-110"
          >
            Connect your site to fix this automatically
            <ArrowRight aria-hidden className="size-4" strokeWidth={1.75} />
          </Link>
        </div>
        <div className="flex max-w-[560px] flex-col gap-2 border-t border-line pt-5">
          <p className="text-[16px] font-medium">Email me the full report</p>
          <LeadForm scanId={scanId} />
        </div>
      </section>
    </div>
  );
}
