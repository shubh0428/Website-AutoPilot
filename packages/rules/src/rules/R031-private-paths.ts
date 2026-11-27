// R031: private or admin paths listed publicly (sitemap, llms.txt, robots.txt, nav or footer links).
// The paths are only reported. They are NEVER fetched.
import type { RuleFinding } from "@autopilot/core";
import { isPrivatePath } from "../patterns";
import { defineRule, outcome } from "./define";
import { llmsLinks } from "./R018-llms-txt";

type Place = "sitemap" | "llms.txt" | "robots.txt" | "site menu" | "footer";

const PLACE_ORDER: Place[] = ["sitemap", "llms.txt", "robots.txt", "site menu", "footer"];

function pathOf(url: string, origin: string): string | null {
  try {
    return new URL(url, origin).pathname;
  } catch {
    return null;
  }
}

export const R031 = defineRule("R031", (ctx) => {
  const { crawl } = ctx;
  const found = new Map<string, { places: Set<Place>; urls: Set<string> }>();
  const add = (url: string, place: Place) => {
    const path = pathOf(url, crawl.origin);
    if (!path || !isPrivatePath(path)) return;
    const entry = found.get(path) ?? { places: new Set<Place>(), urls: new Set<string>() };
    entry.places.add(place);
    entry.urls.add(new URL(path, crawl.origin).toString());
    found.set(path, entry);
  };

  for (const u of crawl.sitemap?.urls ?? []) add(u.loc, "sitemap");
  if (crawl.llmsTxt && crawl.llmsTxt.status < 400)
    for (const u of llmsLinks(crawl.llmsTxt.body, crawl.origin)) add(u, "llms.txt");
  if (crawl.robotsTxt && crawl.robotsTxt.status < 400) {
    for (const line of crawl.robotsTxt.body.split("\n")) {
      const m = /^\s*(?:dis)?allow\s*:\s*(\S+)/i.exec(line);
      if (m) add(m[1]!.replace(/[*$].*$/, ""), "robots.txt");
    }
  }
  for (const page of crawl.pages) {
    for (const l of [...page.raw.links, ...(page.rendered?.links ?? [])]) {
      if (!l.internal || l.href.startsWith("#") || /^javascript:/i.test(l.href)) continue;
      if (l.inNav) add(l.href, "site menu");
      if (l.inFooter) add(l.href, "footer");
    }
  }

  const findings: RuleFinding[] = [];
  for (const [path, e] of found) {
    const places = PLACE_ORDER.filter((p) => e.places.has(p));
    const where = places.length > 1 ? `${places.slice(0, -1).join(", ")} and ${places.at(-1)}` : places[0];
    findings.push({
      severity: "critical",
      titlePlain: `A private admin page (${path}) is listed publicly in your ${where}`,
      evidence: {
        urls: [...e.urls],
        snippets: places.map((p) => ({
          label: `Listed in ${p}`,
          text: `${path} (not opened, reported only)`,
        })),
        numbers: { places: places.length },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
