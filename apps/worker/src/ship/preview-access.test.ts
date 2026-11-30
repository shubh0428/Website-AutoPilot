import { afterEach, describe, expect, it } from "vitest";
import { isVercelPreview, looksProtected, previewHeaders } from "./preview-access";

const KEY = "VERCEL_AUTOMATION_BYPASS_SECRET";
afterEach(() => delete process.env[KEY]);

describe("Vercel preview protection", () => {
  it("sends the bypass only to Vercel preview addresses", () => {
    process.env[KEY] = "s3cret";
    expect(previewHeaders("https://site-abc123.vercel.app/about")["x-vercel-protection-bypass"]).toBe(
      "s3cret",
    );
    // Never to the client's own domain, and never to anyone else.
    expect(previewHeaders("https://www.clientsite.com/")).toEqual({});
    expect(previewHeaders("https://evil.example/vercel.app")).toEqual({});
  });

  it("sends nothing when no secret is set", () => {
    expect(previewHeaders("https://site-abc123.vercel.app/")).toEqual({});
  });

  it("knows a Vercel login redirect from an ordinary one", () => {
    expect(looksProtected(302, { location: "https://vercel.com/sso-api?url=x" })).toBe(true);
    expect(looksProtected(401, {})).toBe(true);
    expect(looksProtected(302, { location: "https://www.clientsite.com/new-home" })).toBe(false);
    expect(looksProtected(200, {})).toBe(false);
  });

  it("recognises preview hosts", () => {
    expect(isVercelPreview("https://x.vercel.app")).toBe(true);
    expect(isVercelPreview("https://clientsite.com")).toBe(false);
  });
});
