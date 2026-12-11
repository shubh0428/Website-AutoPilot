import { describe, expect, it } from "vitest";
import { changeHash } from "./change-hash";

const footerFix = [{ path: "src/components/Footer.tsx", content: '<img loading="lazy" />' }];

describe("recognising the same change twice", () => {
  // The fault behind this: a footer appears on every page, so the same one line fix was raised
  // once per page and opened an identical pull request each time.
  it("gives one fingerprint for the same change reached from two different pages", () => {
    expect(changeHash(footerFix)).toBe(changeHash([{ ...footerFix[0]! }]));
  });

  it("does not care what order the files arrive in", () => {
    const a = [
      { path: "src/a.tsx", content: "one" },
      { path: "src/b.tsx", content: "two" },
    ];
    const b = [
      { path: "src/b.tsx", content: "two" },
      { path: "src/a.tsx", content: "one" },
    ];
    expect(changeHash(a)).toBe(changeHash(b));
  });

  it("tells apart two changes to the same file", () => {
    expect(changeHash(footerFix)).not.toBe(
      changeHash([{ path: "src/components/Footer.tsx", content: '<img loading="eager" />' }]),
    );
  });

  it("tells apart the same content written to different files", () => {
    expect(changeHash(footerFix)).not.toBe(
      changeHash([{ path: "src/components/Header.tsx", content: '<img loading="lazy" />' }]),
    );
  });

  it("tells a deletion apart from a change", () => {
    expect(changeHash([{ path: "src/a.tsx", content: null }])).not.toBe(
      changeHash([{ path: "src/a.tsx", content: "" }]),
    );
  });

  // A picture and a source file can hold the same characters and mean entirely different things.
  it("tells apart the same characters written as text and as bytes", () => {
    expect(changeHash([{ path: "a.png", content: "AAAA", encoding: "base64" }])).not.toBe(
      changeHash([{ path: "a.png", content: "AAAA" }]),
    );
  });
});
