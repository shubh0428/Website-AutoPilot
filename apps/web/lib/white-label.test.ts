import { describe, expect, it } from "vitest";
import {
  checkAccent,
  checkDomain,
  checkLogoUrl,
  parseWhiteLabelInput,
  resolveWhiteLabel,
} from "./white-label";

describe("checkAccent", () => {
  it("accepts a mid tone that reads on both backgrounds and normalises it", () => {
    expect(checkAccent("2f6feb")).toEqual({ ok: true, value: "#2F6FEB" });
    expect(checkAccent("#e5484d")).toEqual({ ok: true, value: "#E5484D" });
  });

  it("rejects colours that fail on the light or the dark background with a plain message", () => {
    const tooLight = checkAccent("#C8F031");
    expect(tooLight.ok).toBe(false);
    if (!tooLight.ok) expect(tooLight.error).toMatch(/light background/);
    const tooDark = checkAccent("#111");
    expect(tooDark.ok).toBe(false);
    if (!tooDark.ok) expect(tooDark.error).toMatch(/dark background/);
  });

  it("rejects text that is not a hex colour", () => {
    expect(checkAccent("blue").ok).toBe(false);
  });
});

describe("logo and domain", () => {
  it("allows https logos only", () => {
    expect(checkLogoUrl("https://cdn.example.com/logo.svg").ok).toBe(true);
    expect(checkLogoUrl("http://cdn.example.com/logo.svg").ok).toBe(false);
    expect(checkLogoUrl("javascript:alert(1)").ok).toBe(false);
  });

  it("allows a bare host name only", () => {
    expect(checkDomain("Reports.Agency.com")).toEqual({ ok: true, value: "reports.agency.com" });
    expect(checkDomain("https://agency.com").ok).toBe(false);
    expect(checkDomain("agency").ok).toBe(false);
  });
});

describe("white label settings", () => {
  it("needs a name and drops empty optional fields", () => {
    expect(parseWhiteLabelInput({ name: " ", logoUrl: "", accent: "", domain: "" })).toMatchObject({
      ok: false,
      field: "name",
    });
    expect(parseWhiteLabelInput({ name: "Nord  Studio", logoUrl: "", accent: "", domain: "" })).toEqual({
      ok: true,
      value: { name: "Nord Studio" },
    });
  });

  it("applies only on the agency plan and re-checks stored values", () => {
    const stored = { name: "Nord", logoUrl: "http://x.com/a.png", accent: "#2F6FEB", domain: "r.nord.com" };
    expect(resolveWhiteLabel("growth", stored).name).toBe("Autopilot Core");
    expect(resolveWhiteLabel("agency", stored)).toEqual({
      name: "Nord",
      logoUrl: null,
      accent: "#2F6FEB",
      accentInk: "#FFFFFF",
      domain: "r.nord.com",
    });
  });
});
