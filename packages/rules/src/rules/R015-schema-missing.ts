// R015: no Organization, LocalBusiness, Product or FAQ schema. JSON-LD types expected per page type:
// home: Organization or LocalBusiness (or a subtype), plus LocalBusiness when the page shows an
// address or phone number; product and project pages: Product, RealEstateListing or Offer;
// blog pages: Article or BlogPosting; location pages: LocalBusiness or Place; pages with 2+
// question headings: FAQPage.
import type { CrawlPage, RuleFinding } from "@autopilot/core";
import { defineRule, outcome } from "./define";
import { isLive, primary } from "./R003-broken-links";

const LOCAL_BUSINESS = new Set([
  "LocalBusiness",
  "RealEstateAgent",
  "ProfessionalService",
  "Store",
  "Restaurant",
  "FoodEstablishment",
  "HomeAndConstructionBusiness",
  "LegalService",
  "Attorney",
  "MedicalBusiness",
  "Dentist",
  "HealthAndBeautyBusiness",
  "AutomotiveBusiness",
  "FinancialService",
  "LodgingBusiness",
  "Hotel",
  "TravelAgency",
  "SportsActivityLocation",
  "EntertainmentBusiness",
  "EmploymentAgency",
  "GeneralContractor",
  "Electrician",
  "Plumber",
  "RoofingContractor",
  "HousePainter",
  "Locksmith",
  "MovingCompany",
]);
const ORGANIZATION = new Set([
  ...LOCAL_BUSINESS,
  "Organization",
  "Corporation",
  "OnlineBusiness",
  "OnlineStore",
  "NGO",
  "EducationalOrganization",
  "GovernmentOrganization",
  "MedicalOrganization",
  "SportsOrganization",
  "NewsMediaOrganization",
  "Airline",
]);
const PRODUCT = new Set([
  "Product",
  "RealEstateListing",
  "Offer",
  "AggregateOffer",
  "Apartment",
  "House",
  "SingleFamilyResidence",
  "Residence",
  "Accommodation",
  "Vehicle",
  "Service",
]);
const ARTICLE = new Set(["Article", "BlogPosting", "NewsArticle", "TechArticle", "Report"]);
const PLACE = new Set([...LOCAL_BUSINESS, "Place", "Residence", "ApartmentComplex", "Landform", "City"]);

const ADDRESS_RE =
  /\b(?:office|suite|unit|floor|building|villa|p\.?\s?o\.?\s?box)\s*(?:no\.?\s*)?\d+|\b\d+\s+[\p{L}]+\s+(?:street|st|road|rd|avenue|ave|boulevard|blvd|lane|ln|drive|dr)\b/iu;
const PHONE_RE = /(?:\+|\b00)\d{1,3}[\s.()-]*\d{1,4}[\s.()-]*\d{3,4}[\s.-]?\d{3,4}\b|href="tel:/i;

function types(page: CrawlPage): Set<string> {
  const out = new Set<string>();
  for (const entry of [...page.raw.jsonld, ...(page.rendered?.jsonld ?? [])]) {
    if (!entry || typeof entry !== "object") continue;
    const t = (entry as Record<string, unknown>)["@type"];
    for (const v of Array.isArray(t) ? t : [t])
      if (typeof v === "string") out.add(v.replace(/^https?:\/\/schema\.org\//, ""));
  }
  return out;
}

const hasAny = (have: Set<string>, want: Set<string>) => [...have].some((t) => want.has(t));

export const R015 = defineRule("R015", (ctx) => {
  const findings: RuleFinding[] = [];
  for (const page of ctx.crawl.pages.filter(isLive)) {
    const have = types(page);
    const cap = primary(page);
    const found = [...have].join(", ") || "none";
    const push = (
      severity: RuleFinding["severity"],
      titlePlain: string,
      verified = true,
      extra?: { label: string; text: string },
    ) =>
      findings.push({
        pageUrl: page.url,
        severity,
        titlePlain,
        evidence: {
          urls: [page.url],
          snippets: [{ label: "Schema types found", text: found }, ...(extra ? [extra] : [])],
          verified,
        },
      });

    const isHome = page.pageType === "home" || page.path === "/";
    if (isHome) {
      if (!hasAny(have, ORGANIZATION)) {
        push(
          "high",
          "Your home page does not describe your business in a form search engines and AI tools can read, such as your name, logo and contact details.",
        );
      } else if (!hasAny(have, LOCAL_BUSINESS)) {
        const contact =
          cap.visibleText.match(ADDRESS_RE)?.[0] ??
          cap.html.match(PHONE_RE)?.[0] ??
          cap.visibleText.match(PHONE_RE)?.[0];
        if (contact) {
          push(
            "medium",
            "Your home page shows an address or phone number, but does not give it to search engines in a form they can read, so you miss local search results.",
            false,
            { label: "Contact detail on the page", text: contact },
          );
        }
      }
    }
    if ((page.pageType === "product" || page.pageType === "project") && !hasAny(have, PRODUCT)) {
      push(
        "medium",
        "This page does not describe its product or property in a form search engines can read, so it gets no price or details in search results.",
      );
    }
    if (page.pageType === "blog" && !hasAny(have, ARTICLE)) {
      push(
        "medium",
        "This article is not marked as an article for search engines, so it misses author and date details in search results.",
      );
    }
    if (page.pageType === "location" && !hasAny(have, PLACE)) {
      push(
        "medium",
        "This location page does not describe the place in a form search engines can read, so it misses local search results.",
      );
    }
    const questions = cap.headings.filter(
      (h) => (h.level === 2 || h.level === 3) && h.text.trim().endsWith("?"),
    );
    if (questions.length >= 2 && !have.has("FAQPage")) {
      push(
        "low",
        "This page answers common questions, but does not mark them for search engines, so it misses question results.",
        true,
        {
          label: "Questions on the page",
          text: questions
            .slice(0, 5)
            .map((q) => q.text)
            .join(" | "),
        },
      );
    }
  }
  return outcome(findings);
});
