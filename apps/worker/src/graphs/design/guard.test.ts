import { describe, expect, it } from "vitest";
import { checkGuardrails, type Baseline, type MeasuredPage } from "./guard";

const baseline: Baseline = { lcpMs: 2000, botWordCount: 500, headingCount: 10 };

const good: MeasuredPage = {
  lcpMs: 1200,
  cls: 0.01,
  botWordCount: 800,
  headingCount: 22,
  textInCanvasOrImageOnly: [],
  flashesPerSecond: 0,
  logoAltered: false,
  unapprovedLicences: [],
};

describe("what stops a design reaching a client", () => {
  it("passes a design that is better on every count", () => {
    const report = checkGuardrails(good, baseline);
    expect(report.passed).toBe(true);
    expect(report.failures).toEqual([]);
  });

  it("refuses a design whose speed could not be measured, rather than assuming it is fine", () => {
    const report = checkGuardrails({ ...good, lcpMs: null }, baseline);
    expect(report.passed).toBe(false);
    expect(report.failures.join(" ")).toContain("never appeared");
  });

  it("refuses a design that lost text a search engine could read", () => {
    const report = checkGuardrails({ ...good, botWordCount: 400 }, baseline);
    expect(report.passed).toBe(false);
    expect(report.failures.join(" ")).toContain("Text has been lost");
  });

  it("refuses a design that dropped headings", () => {
    const report = checkGuardrails({ ...good, headingCount: 4 }, baseline);
    expect(report.passed).toBe(false);
  });

  it("refuses a design that traps key text inside a picture", () => {
    const report = checkGuardrails(
      { ...good, textInCanvasOrImageOnly: ["the page is mostly canvas"] },
      baseline,
    );
    expect(report.passed).toBe(false);
  });

  it("refuses a design that flashes faster than is safe", () => {
    expect(checkGuardrails({ ...good, flashesPerSecond: 4 }, baseline).passed).toBe(false);
  });

  it("refuses a design that altered the logo", () => {
    expect(checkGuardrails({ ...good, logoAltered: true }, baseline).passed).toBe(false);
  });

  it("refuses a design built from something we may not ship", () => {
    expect(checkGuardrails({ ...good, unapprovedLicences: ["React Bits"] }, baseline).passed).toBe(false);
  });

  it("allows a small slowdown but not a large one", () => {
    // Five percent slower than today is tolerated, far more is not.
    expect(checkGuardrails({ ...good, lcpMs: 2090 }, baseline).passed).toBe(true);
    expect(checkGuardrails({ ...good, lcpMs: 4000 }, baseline).passed).toBe(false);
  });

  it("never reports passed while a single check failed", () => {
    const report = checkGuardrails({ ...good, cls: 0.5 }, baseline);
    const anyFailed = report.results.some((r) => !r.passed);
    expect(anyFailed).toBe(true);
    expect(report.passed).toBe(false);
  });
});
