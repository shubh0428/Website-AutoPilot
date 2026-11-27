// R002: missing pages answer "200 OK" (soft 404). Scout requests random nonexistent paths;
// any 2xx answer means made up addresses look like real pages to search engines.
import { defineRule, outcome, untested } from "./define";

export const R002 = defineRule("R002", (ctx) => {
  const probes = ctx.crawl.notFoundProbes;
  if (probes.length === 0) return untested();
  const ok = probes.filter((p) => p.status >= 200 && p.status < 300);
  if (ok.length === 0) return outcome([]);
  return outcome([
    {
      severity: "high",
      titlePlain:
        "Addresses that do not exist on your site still open as normal pages, so search engines can fill up with junk pages.",
      evidence: {
        urls: ok.map((p) => p.url),
        snippets: ok.map((p) => ({
          label: `${p.url} answered ${p.status}`,
          text: `${p.wordCount} words${p.title ? `, title: ${p.title}` : ""}`,
        })),
        numbers: { probes: probes.length, answeredOk: ok.length },
        verified: true,
      },
    },
  ]);
});
