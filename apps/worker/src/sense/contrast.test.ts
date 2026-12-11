import { describe, expect, it } from "vitest";
import { measuredContrast } from "./contrast";

describe("reading what the accessibility check measured", () => {
  it("takes the exact values when the check hands them over", () => {
    const m = measuredContrast({
      target: [".muted"],
      any: [
        {
          data: {
            fgColor: "#999999",
            bgColor: "#ffffff",
            contrastRatio: 2.84,
            fontSize: "12.0pt (16px)",
            fontWeight: "normal",
          },
        },
      ],
    });
    expect(m).toEqual({
      selector: ".muted",
      foreground: "#999999",
      background: "#ffffff",
      ratio: 2.84,
      fontSizePx: 16,
      bold: false,
    });
  });

  it("reads them out of the sentence when that is all there is", () => {
    const m = measuredContrast({
      target: [["div", "p.lead"]],
      failureSummary:
        "Element has insufficient color contrast of 2.84 (foreground color: #999999, background color: #ffffff, font size: 12.0pt (16px), font weight: normal). Expected contrast ratio of 4.5:1",
    });
    expect(m.selector).toBe("div p.lead");
    expect(m.foreground).toBe("#999999");
    expect(m.background).toBe("#ffffff");
    expect(m.ratio).toBe(2.84);
    expect(m.fontSizePx).toBe(16);
  });

  it("notices large bold text, which passes at a lower bar", () => {
    const m = measuredContrast({
      target: ["h2"],
      failureSummary:
        "Element has insufficient color contrast of 3.1 (foreground color: #777777, background color: #ffffff, font size: 18.0pt (24px), font weight: bold).",
    });
    expect(m.fontSizePx).toBe(24);
    expect(m.bold).toBe(true);
  });

  it("leaves out anything it cannot read, rather than guessing", () => {
    const m = measuredContrast({ target: [".x"], failureSummary: "Element has insufficient color contrast" });
    expect(m.selector).toBe(".x");
    expect(m.foreground).toBeUndefined();
    expect(m.background).toBeUndefined();
  });

  it("does not mistake one colour for the other", () => {
    const m = measuredContrast({
      target: ["a"],
      failureSummary: "contrast of 1.9 (foreground color: #ffffff, background color: #eeeeee, font size: 9.0pt (12px))",
    });
    expect(m.foreground).toBe("#ffffff");
    expect(m.background).toBe("#eeeeee");
  });
});
