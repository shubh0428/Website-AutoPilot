// R005: redirect chains and http/https or www duplicates. Scout follows redirects for the host
// variants; each chain lists every response in order. Flags chains with more than 1 redirect,
// redirects that are not permanent (301 or 308), variants that end in an error, and variants
// that do not end on one single address.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

function finalAddress(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return url;
  }
}

export const R005 = defineRule("R005", (ctx) => {
  const variants = (ctx.crawl.hostVariants ?? []).filter((v) => v.chain.length > 0);
  if (variants.length === 0) return untested();

  const findings: RuleFinding[] = [];
  const finals = new Map<string, string[]>();
  for (const v of variants) {
    const redirects = v.chain.filter((s) => s.status >= 300 && s.status < 400);
    const last = v.chain[v.chain.length - 1]!;
    const steps = v.chain.map((s) => `${s.status} ${s.url}`).join(" then ");
    const evidence = {
      urls: [v.requested, ...v.chain.map((s) => s.url)],
      snippets: [{ label: "Redirect path", text: steps }],
      numbers: { redirects: redirects.length },
      verified: true,
    };
    if (last.status >= 300) {
      findings.push({
        pageUrl: v.requested,
        severity: "high",
        titlePlain: `People who type ${v.requested} do not reach your site, the address ends with error ${last.status}.`,
        evidence,
      });
      continue;
    }
    if (redirects.length > 1) {
      findings.push({
        pageUrl: v.requested,
        severity: "medium",
        titlePlain: `Visitors to ${v.requested} are passed through ${redirects.length} redirects before reaching your site, which slows them down and weakens rankings.`,
        evidence,
      });
    }
    const temporary = redirects.filter((s) => s.status !== 301 && s.status !== 308);
    if (temporary.length > 0) {
      findings.push({
        pageUrl: v.requested,
        severity: "medium",
        titlePlain: `${v.requested} uses a temporary redirect, so search engines may keep treating it as a separate site.`,
        evidence,
      });
    }
    const key = finalAddress(last.url);
    finals.set(key, [...(finals.get(key) ?? []), v.requested]);
  }

  if (finals.size > 1) {
    findings.push({
      severity: "high",
      titlePlain: `Your site opens on ${finals.size} different addresses instead of sending everyone to one main address, which splits your search rankings.`,
      evidence: {
        urls: [...finals.keys()],
        snippets: [...finals.entries()].map(([final, from]) => ({
          label: final,
          text: `reached from ${from.join(", ")}`,
        })),
        numbers: { distinctAddresses: finals.size },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
