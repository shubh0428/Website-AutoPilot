import { afterAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { repairContrast } from "./repair";

const BRAND = ["#39322d", "#d4632b", "#eee9e3", "#1d1611"];

let browser: Browser | null = null;
const open = async (): Promise<Browser> => (browser ??= await chromium.launch({ headless: true }));
afterAll(async () => {
  await browser?.close();
});

const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<style>body{margin:0;font-family:system-ui,sans-serif}</style></head><body>${body}</body></html>`;

describe("repairing text nobody can read", () => {
  it("leaves a readable page completely alone", async () => {
    const html = page(
      `<main style="background:#eee9e3"><p style="color:#39322d;font-size:16px">Readable copy.</p></main>`,
    );
    const result = await repairContrast(await open(), html, BRAND);
    expect(result.changes).toEqual([]);
    expect(result.html).toBe(html);
  });

  it("fixes cream text on white, which is all but invisible", async () => {
    const html = page(
      `<nav style="background:#ffffff"><a class="nav-link" style="color:#eee9e3;font-size:14px" href="/x">Blog</a></nav>`,
    );
    const result = await repairContrast(await open(), html, BRAND);
    expect(result.changes.length).toBe(1);
    expect(result.changes[0]).toContain("could not be read");
    expect(result.html).toContain("contrast repair");
    expect(result.html).toMatch(/color:#(000000|1d1611)/);
  });

  it("fixes a near miss, where the colour looks fine but measures below the floor", async () => {
    // A darkened brand orange with dark text on it: 3.4 against a floor of 4.5.
    const html = page(
      `<p class="btn" style="background:#bb5928;color:#321f14;font-size:15px">Get a consultation</p>`,
    );
    const result = await repairContrast(await open(), html, BRAND);
    expect(result.changes.length).toBe(1);
  });

  it("never changes the background, only the text", async () => {
    const html = page(
      `<p class="btn" style="background:#bb5928;color:#321f14;font-size:15px">Get a consultation</p>`,
    );
    const result = await repairContrast(await open(), html, BRAND);
    expect(result.html).toContain("background:#bb5928");
    expect(result.changes[0]).toContain("changed the text to");
  });

  it("allows large text its lower bar, as the accessibility rules do", async () => {
    // The brand ink on the brand orange measures 3.37 to 1: too low for body text, fine for a heading.
    const small = page(`<p style="background:#d4632b;color:#39322d;font-size:14px">Small copy here.</p>`);
    const large = page(`<h1 style="background:#d4632b;color:#39322d;font-size:40px">Big heading</h1>`);
    expect((await repairContrast(await open(), small, BRAND)).changes.length).toBe(1);
    expect((await repairContrast(await open(), large, BRAND)).changes).toEqual([]);
  });

  it("picks a brand colour rather than defaulting to black", async () => {
    const html = page(
      `<p style="background:#1d1611;color:#766a60;font-size:16px">Copy on a dark ground.</p>`,
    );
    const result = await repairContrast(await open(), html, BRAND);
    expect(result.html).toMatch(/color:#(eee9e3|ffffff)/);
  });
});
