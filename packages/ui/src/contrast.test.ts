import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";

describe("contrast", () => {
  it("matches the RichKey audit numbers", () => {
    expect(contrastRatio("#BE9B3F", "#FFFFFF")).toBeCloseTo(2.64, 1);
    expect(contrastRatio("#BE9B3F", "#000000")).toBeCloseTo(7.95, 1);
  });
});
