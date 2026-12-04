import { afterAll, describe, expect, it } from "vitest";
import { Renderer, activeBrowser, shutdownBrowser } from "./lens";

const PAGE = "data:text/html,<html><body><h1>hello</h1></body></html>";

// A real Chromium runs here on purpose: the saving only exists in a real process.
describe("Renderer memory behaviour", () => {
  afterAll(async () => {
    await shutdownBrowser();
  });

  it("reuses one browser across jobs, and releases each job's pages", async () => {
    const signal = new AbortController().signal;

    const first = new Renderer();
    await first.render(PAGE, { signal, origin: "data:" });
    const browser = await activeBrowser();
    expect(browser).not.toBeNull();
    await first.close();
    // The job's pages are gone, so its memory is released.
    expect(browser!.contexts()).toHaveLength(0);
    // The browser itself is still up, ready for the next job.
    expect(browser!.isConnected()).toBe(true);

    const second = new Renderer();
    await second.render(PAGE, { signal, origin: "data:" });
    // Same object means the same Chromium process: no second browser was launched.
    expect(await activeBrowser()).toBe(browser);
    await second.close();
    expect(browser!.contexts()).toHaveLength(0);
  }, 120_000);

  it("starts a fresh browser if the old one died", async () => {
    const signal = new AbortController().signal;
    await shutdownBrowser();
    const r = new Renderer();
    await r.render(PAGE, { signal, origin: "data:" });
    expect((await activeBrowser())?.isConnected()).toBe(true);
    await r.close();
  }, 120_000);
});
