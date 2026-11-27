import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R007 } from "./R007-entity-pages";

const O = "https://studionord.example";
const cards = (linked: boolean) =>
  `<div class="grid">${["Nyhavn Apartment", "Vesterbro Office", "Frederiksberg Townhouse"]
    .map(
      (n) =>
        `<div class="card"><h3>${n}</h3>${linked ? `<a href="/projects/${n.toLowerCase().replace(/ /g, "-")}">View</a>` : "<button>Enquire</button>"}</div>`,
    )
    .join("")}</div>`;

describe("R007 entity pages", () => {
  it("flags RichKey project cards with no page of their own", async () => {
    const r = await R007.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.evidence.snippets?.[0]?.text).toContain("Equiterra 2");
    expect(r.findings[0]?.evidence.verified).toBe(false);
  });

  it("flags fact list entries without a page", async () => {
    const home = makePage({ url: `${O}/`, raw: healthyHtml() });
    const r = await R007.test(
      makeContext(makeCrawl(`${O}/`, [home]), {
        facts: [
          { key: "projects", value: [{ name: "Nyhavn Apartment" }, "Vesterbro Office"], confirmed: true },
        ],
      }),
    );
    expect(r.findings[0]?.evidence.numbers).toEqual({ withoutPage: 2, total: 2 });
  });

  it("passes when every card links to its own page", async () => {
    const html = healthyHtml({ body: cards(true) });
    const r = await R007.test(
      makeContext(makeCrawl(`${O}/`, [makePage({ url: `${O}/`, raw: html, rendered: html })])),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });

  it("flags unlinked cards and is untested without cards or facts", async () => {
    const html = healthyHtml({ body: cards(false) });
    const flagged = await R007.test(
      makeContext(makeCrawl(`${O}/`, [makePage({ url: `${O}/`, raw: html, rendered: html })])),
    );
    expect(flagged.findings[0]?.evidence.numbers?.withoutPage).toBe(3);
    const plain = healthyHtml();
    const r = await R007.test(
      makeContext(makeCrawl(`${O}/`, [makePage({ url: `${O}/`, raw: plain, rendered: plain })])),
    );
    expect(r).toMatchObject({ tested: false });
  });
});
