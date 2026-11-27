import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R032 } from "./R032-api-leaks";

const URL = "https://studionord.example/";
const html = healthyHtml();
const pageWith = (networkJson: { url: string; body: unknown }[]) =>
  makePage({ url: URL, raw: html, rendered: html, renderedExtras: { networkJson } });

describe("R032 API leaks", () => {
  it("reports 21 of 25 RichKey project records as drafts", async () => {
    const r = await R032.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.titlePlain).toBe(
      "Your site publicly loads 21 of 25 records that are unpublished drafts",
    );
    expect(r.findings[0]?.evidence.numbers).toEqual({ drafts: 21, total: 25 });
  });

  it("never reads lead, user or contact data", async () => {
    const drafts = [{ id: 1, status: "draft" }];
    const r = await R032.test(
      makeContext(
        makeCrawl(URL, [
          pageWith([
            { url: "https://api.example/entities/Lead", body: drafts },
            { url: "https://api.example/feed", body: { leads: drafts, users: drafts } },
            { url: "https://api.example/mixed", body: [{ type: "contact", draft: true }] },
          ]),
        ]),
      ),
    );
    expect(r).toMatchObject({ tested: true, passed: true, findings: [] });
  });

  it("checks every draft flag shape", async () => {
    const body = {
      items: [
        { draft: true },
        { isPublished: false },
        { visibility: "private" },
        { status: "unpublished" },
        { published: true },
      ],
    };
    const r = await R032.test(
      makeContext(makeCrawl(URL, [pageWith([{ url: "https://api.example/posts", body }])])),
    );
    expect(r.findings[0]?.evidence.numbers).toEqual({ drafts: 4, total: 5 });
  });

  it("is untested without network capture and passes published only data", async () => {
    expect((await R032.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html })])))).tested).toBe(
      false,
    );
    const r = await R032.test(
      makeContext(
        makeCrawl(URL, [
          pageWith([{ url: "https://api.example/projects", body: [{ id: 1, is_published: true }] }]),
        ]),
      ),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
