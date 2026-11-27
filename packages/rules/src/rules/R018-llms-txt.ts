// R018: llms.txt is missing, lists private URLs, or carries no facts. Private URLs are reported, never fetched.
import type { RuleFinding } from "@autopilot/core";
import { isPrivatePath } from "../patterns";
import { defineRule, outcome } from "./define";

const LINK_RE = /\]\(\s*([^)\s]+)\s*\)|(https?:\/\/[^\s)<>"']+)/g;
const PHONE_RE = /(?:\+|00)\d[\d\s().-]{6,}\d/;
const ADDRESS_RE =
  /\b(?:street|st\.|road|rd\.|avenue|ave\.|building|tower|floor|suite|office|p\.?\s?o\.?\s?box|square|plaza)\b/i;

/** Links listed in an llms.txt body, as absolute URLs where possible. */
export function llmsLinks(body: string, origin: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(LINK_RE)) {
    const href = m[1] ?? m[2];
    if (!href) continue;
    try {
      out.add(new URL(href, origin).toString());
    } catch {
      out.add(href);
    }
  }
  return [...out];
}

/** True when the text, with links removed, states something concrete: a number, a phone or an address. */
function hasFacts(body: string): boolean {
  const lines = body
    .split("\n")
    .map((l) =>
      l
        .replace(/\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/https?:\/\/\S+/g, "")
        .trim(),
    )
    .filter((l) => l && !l.startsWith("#"));
  return lines.some((l) => /\d/.test(l) || PHONE_RE.test(l) || ADDRESS_RE.test(l));
}

export const R018 = defineRule("R018", (ctx) => {
  const llms = ctx.crawl.llmsTxt;
  const url = llms?.url ?? new URL("/llms.txt", ctx.crawl.origin).toString();
  if (!llms || llms.status >= 400 || !llms.body.trim()) {
    return outcome([
      {
        severity: "low",
        titlePlain: "Your site has no llms.txt file, so AI tools get no map of your site",
        evidence: { urls: [url], numbers: llms ? { status: llms.status } : undefined, verified: true },
      },
    ]);
  }
  const findings: RuleFinding[] = [];
  const privateLinks = llmsLinks(llms.body, ctx.crawl.origin).filter((l) => isPrivatePath(l));
  if (privateLinks.length > 0) {
    findings.push({
      severity: "critical",
      titlePlain: `Your llms.txt file lists ${privateLinks.length === 1 ? "a private page" : `${privateLinks.length} private pages`} for every AI tool to see`,
      evidence: {
        urls: [url],
        snippets: privateLinks.map((l) => ({ label: "Private link in llms.txt (not opened)", text: l })),
        numbers: { privateLinks: privateLinks.length },
        verified: true,
      },
    });
  }
  if (!hasFacts(llms.body)) {
    findings.push({
      severity: "medium",
      titlePlain: "Your llms.txt file has no key facts such as numbers, phone or address",
      evidence: {
        urls: [url],
        snippets: [{ label: "llms.txt", text: llms.body.slice(0, 400) }],
        verified: true,
      },
    });
  }
  return outcome(findings);
});
