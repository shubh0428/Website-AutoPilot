import { describe, expect, it } from "vitest";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R020 } from "./R020-nap-consistency";

const URL = "https://richkey.ae/";

describe("R020 NAP consistency", () => {
  it("flags different phone formats, brand spellings and address forms", async () => {
    const home = makePage({
      url: URL,
      raw: healthyHtml({ body: "RichKey Properties. Call +971 4 123 4567 today." }),
    });
    const contact = makePage({
      url: `${URL}contact`,
      raw: healthyHtml({
        body: "Rich Key Properties</p><p>Call 04 123 4567</p><p>Office 204no, Bay Square, Business Bay, Dubai.",
      }),
    });
    const r = await R020.test(
      makeContext(makeCrawl(URL, [home, contact]), {
        facts: [{ key: "address", value: "Office 204, Bay Square, Business Bay, Dubai", confirmed: true }],
      }),
    );
    expect(r.passed).toBe(false);
    const titles = r.findings.map((f) => f.titlePlain);
    expect(titles).toContain("Your phone number is written 2 different ways");
    expect(titles).toContain("Your business name is spelled 2 different ways: RichKey, Rich Key");
    expect(titles).toContain("Your address is written 2 different ways");
  });

  it("flags two different phone numbers", async () => {
    const a = makePage({ url: URL, raw: healthyHtml({ body: "Call +971 4 123 4567" }) });
    const b = makePage({ url: `${URL}contact`, raw: healthyHtml({ body: "Call +971 4 765 4321" }) });
    const r = await R020.test(makeContext(makeCrawl(URL, [a, b])));
    expect(r.findings.map((f) => f.titlePlain)).toContain("Your site shows 2 different phone numbers");
  });

  it("passes when name, phone and address match everywhere", async () => {
    const body = "RichKey Properties. Call +971 4 123 4567</p><p>Office 204, Bay Square, Business Bay, Dubai";
    const r = await R020.test(
      makeContext(
        makeCrawl(URL, [
          makePage({ url: URL, raw: healthyHtml({ body }) }),
          makePage({ url: `${URL}contact`, raw: healthyHtml({ body }) }),
        ]),
        {
          facts: [{ key: "address", value: "Office 204, Bay Square, Business Bay, Dubai", confirmed: true }],
        },
      ),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });

  it("is untested with fewer than 2 sources", async () => {
    const r = await R020.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml() })])));
    expect(r.tested).toBe(false);
  });
});
