// R021: weak third party proof. AI answers cite no review or portal profile of the brand, or review counts are zero.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

/** Hosts where a business keeps third party profiles AI assistants trust. */
const PROFILE_HOSTS = [
  "google.com",
  "g.page",
  "maps.app.goo.gl",
  "trustpilot.com",
  "yelp.com",
  "facebook.com",
  "linkedin.com",
  "instagram.com",
  "tripadvisor.com",
  "clutch.co",
  "g2.com",
  "capterra.com",
  "crunchbase.com",
  "wikipedia.org",
  "glassdoor.com",
  "houzz.com",
  "bayut.com",
  "propertyfinder.ae",
  "dubizzle.com",
  "reviews.io",
  "yell.com",
  "x.com",
  "twitter.com",
];

const REVIEW_FACT_KEYS = ["rating_google", "reviews_count", "trustpilot_reviews"];

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

const isProfileHost = (host: string) => PROFILE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));

export const R021 = defineRule("R021", (ctx) => {
  const reviewFacts = ctx.facts.filter((f) => REVIEW_FACT_KEYS.includes(f.key));
  const answers = ctx.oracle?.answers ?? [];
  if (answers.length === 0 && reviewFacts.length === 0) return untested();
  const findings: RuleFinding[] = [];

  if (answers.length > 0) {
    const brand = (ctx.site.domain.split(".")[0] ?? "").toLowerCase().replace(/[^a-z\d]/g, "");
    const cited = [...new Set(answers.flatMap((a) => a.citedUrls))];
    const profiles = cited.filter((u) => {
      const host = hostOf(u);
      return (
        isProfileHost(host) &&
        brand.length > 0 &&
        u
          .toLowerCase()
          .replace(/[^a-z\d]/g, "")
          .includes(brand)
      );
    });
    if (profiles.length === 0) {
      findings.push({
        severity: "medium",
        titlePlain: "AI answers do not cite any review site, portal or social profile of your business",
        evidence: {
          urls: cited.slice(0, 10),
          snippets: [
            {
              label: "Prompts checked",
              text: [...new Set(answers.map((a) => a.prompt))].slice(0, 5).join(" | "),
            },
          ],
          numbers: { answers: answers.length, citedUrls: cited.length, brandProfilesCited: 0 },
          verified: true,
        },
      });
    }
  }

  for (const f of reviewFacts) {
    const n = typeof f.value === "number" ? f.value : Number(f.value);
    if (Number.isFinite(n) && n === 0) {
      findings.push({
        severity: "medium",
        titlePlain: `Your business has no reviews on record (${f.key.replace(/_/g, " ")} is 0)`,
        evidence: { urls: f.sourceUrl ? [f.sourceUrl] : [], numbers: { [f.key]: 0 }, verified: f.confirmed },
      });
    }
  }
  return outcome(findings);
});
