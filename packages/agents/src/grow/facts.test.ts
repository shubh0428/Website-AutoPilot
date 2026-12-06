import { describe, expect, it } from "vitest";
import {
  containsValue,
  cleanEmail,
  extractFacts,
  factTier,
  findConflicts,
  parseLlmFacts,
  introducesNonsense,
  replaceFactValue,
} from "./facts";

describe("Ledger fact extraction", () => {
  it("reads phones, emails, addresses and claims without guessing", () => {
    const text = [
      "Studio Nord",
      "Call +45 33 12 34 56 or write to Hello@StudioNord.dk",
      "Bredgade 25, 1260 Copenhagen",
      "Founded in 2012. 120+ finished projects for 300+ happy clients and a team of 8.",
      "15+ years of experience",
    ].join("\n");
    const got = extractFacts(text).map((c) => [c.key, c.value]);
    expect(got).toContainEqual(["phone", "+45 33 12 34 56"]);
    expect(got).toContainEqual(["email", "hello@studionord.dk"]);
    expect(got).toContainEqual(["office_address", "Bredgade 25, 1260 Copenhagen"]);
    expect(got).toContainEqual(["projects_count", 120]);
    expect(got).toContainEqual(["clients_count", 300]);
    expect(got).toContainEqual(["team_size", 8]);
    expect(got).toContainEqual(["founded", 2012]);
    expect(got).toContainEqual(["years_experience", 15]);
  });

  it("drops malformed LLM output", () => {
    expect(
      parseLlmFacts(
        'Here: [{"key":"price_from","value":"DKK 900"},{"key":"Bad Key","value":1},{"key":"x_y","value":{}}]',
      ),
    ).toEqual([{ key: "price_from", value: "DKK 900", text: "DKK 900" }]);
    expect(parseLlmFacts("no json")).toEqual([]);
  });
});

describe("Ledger conflicts", () => {
  it("groups values per key with where they were found", () => {
    const out = findConflicts(
      [
        { key: "projects_count", value: 120, where: "https://a.example/" },
        { key: "projects_count", value: 150, where: "https://a.example/about" },
        { key: "phone", value: "+45 33 12 34 56", where: "https://a.example/" },
        { key: "phone", value: "33 12 34 56", where: "https://a.example/contact" },
      ],
      [{ key: "phone", value: "+45 33123456" }],
    );
    expect(out).toEqual([
      {
        key: "projects_count",
        values: [
          { value: 120, where_found: ["https://a.example/"] },
          { value: 150, where_found: ["https://a.example/about"] },
        ],
      },
    ]);
  });

  it("flags a page phone that differs from the confirmed one", () => {
    const out = findConflicts(
      [{ key: "phone", value: "+45 70 00 00 00", where: "https://a.example/" }],
      [{ key: "phone", value: "+45 33 12 34 56" }],
    );
    expect(out[0]?.values.map((v) => v.where_found)).toEqual([
      ["https://a.example/"],
      ["your confirmed facts"],
    ]);
  });
});

describe("Ledger T04 replacement", () => {
  it("changes a phone in text, tel links and JSON-LD", () => {
    const html =
      '<a href="tel:+4533123456">+45 33 12 34 56</a><script type="application/ld+json">{"telephone":"+45 33 12 34 56"}</script>';
    const out = replaceFactValue(html, "phone", "+45 33 12 34 56", "+45 70 20 30 40")!;
    expect(out).toBe(
      '<a href="tel:+4570203040">+45 70 20 30 40</a><script type="application/ld+json">{"telephone":"+45 70 20 30 40"}</script>',
    );
    expect(containsValue("Ring 33 12 34 56", "phone", "+45 33123456")).toBe(true);
  });

  it("changes numbers only in text, never in attributes", () => {
    const html = '<img width="120" src="a.png"><p>120+ projects and 1200 photos</p>';
    expect(replaceFactValue(html, "projects_count", 120, 150)).toBe(
      '<img width="120" src="a.png"><p>150+ projects and 1200 photos</p>',
    );
    expect(replaceFactValue("- Projects: 120", "projects_count", 120, 150)).toBe("- Projects: 150");
    expect(replaceFactValue("nothing here", "projects_count", 120, 150)).toBeNull();
  });

  it("makes prices and legal claims Red", () => {
    expect(factTier("price_from")).toBe("red");
    expect(factTier("licence")).toBe("red");
    expect(factTier("phone")).toBe("amber");
  });
});

describe("Addresses on pages that run words together", () => {
  // A real footer: phone, address and city with nothing between them once the tags are gone.
  const GLUED = "Get in Touch +91 97201 30734cornelianexecutiveinteriors@gmail.comFaridabad, Haryana";

  it("reads a clean address out of a run on footer", () => {
    const emails = extractFacts(GLUED)
      .filter((c) => c.key === "email")
      .map((c) => c.value);
    expect(emails).toEqual(["cornelianexecutiveinteriors@gmail.com"]);
  });

  it("leaves a normal address exactly as written", () => {
    expect(cleanEmail("Hello.There+tag@Mail.Example.co.uk")).toBe("hello.there+tag@mail.example.co.uk");
    expect(cleanEmail("studio@cornelian.design")).toBe("studio@cornelian.design");
  });

  it("reports nothing rather than an address it cannot trust", () => {
    expect(cleanEmail("someone@example.wobble")).toBeNull();
    expect(cleanEmail("@example.com")).toBeNull();
  });

  it("does not strip digits from an address that is already correct", () => {
    expect(cleanEmail("2024team@example.com")).toBe("2024team@example.com");
  });
});

describe("Changing a fact only where the page states it", () => {
  // The real llms.txt that was corrupted on a live client site.
  const LLMS = [
    "# Cornelian Executive Interiors",
    "",
    "> Luxury interior design and build firm serving Noida and Delhi NCR.",
    "",
    "## Key facts",
    "- Location: Noida, Delhi NCR, India",
    "- Areas served: Noida, Greater Noida, Ghaziabad, Delhi, Gurugram, Faridabad",
    "- [Home](https://example.com/): interior designers in Noida & NCR",
  ].join("\n");

  it("never writes Greater Greater Noida into a list of areas", () => {
    const out = replaceFactValue(LLMS, "project_location", "Noida", "Greater Noida");
    expect(out).not.toMatch(/Greater Greater/);
    expect(out ?? LLMS).toContain("- Areas served: Noida, Greater Noida, Ghaziabad");
  });

  it("leaves the summary line and the link text alone", () => {
    const out = replaceFactValue(LLMS, "project_location", "Noida", "Greater Noida") ?? LLMS;
    expect(out).toContain("firm serving Noida and Delhi NCR");
    expect(out).toContain("interior designers in Noida & NCR");
  });

  it("changes the value on the line that states the fact", () => {
    const out = replaceFactValue("- Location: Noida, India", "location", "Noida", "Gurugram");
    expect(out).toBe("- Location: Gurugram, India");
  });

  it("proposes nothing when the file never states that fact", () => {
    const text = "We work across Noida and love it here in Noida.";
    expect(replaceFactValue(text, "service_area", "Noida", "NCR")).toBeNull();
  });

  it("throws away a result that invents a doubled word", () => {
    expect(
      introducesNonsense("Areas: Noida, Greater Noida", "Areas: Greater Noida, Greater Greater Noida"),
    ).toBe(true);
    expect(introducesNonsense("designers in Noida & NCR", "designers in NCR & NCR")).toBe(true);
    expect(introducesNonsense("Location: Noida", "Location: Gurugram")).toBe(false);
  });

  it("keeps a doubling the page already had", () => {
    const had = "The the quick brown fox. Location: Noida";
    expect(replaceFactValue(had, "location", "Noida", "Gurugram")).toBe(
      "The the quick brown fox. Location: Gurugram",
    );
  });
});
