// Shared contract suite every SiteConnector must pass (spec section 28). Used by each connector's tests
// against a sandbox (mock HTTP or local mock platform). Call inside a vitest file.
import { describe, expect, it } from "vitest";
import type { ChangeRequest, SiteConnector } from "@autopilot/core";

export interface ContractHarness {
  connector: SiteConnector;
  /** A small, valid change for this platform that makes `marker` appear on the live page at `path`. */
  change: ChangeRequest;
  path: string;
  marker: string;
  /** Origin visitors use, for example https://example.com. */
  liveOrigin: string;
  /** Reads what visitors see at `path` right now. */
  readLive: (path: string) => Promise<string>;
  /** Lets a human reviewer approve when the platform needs it (branch protection, approval). */
  approve?: (draftRef: string) => Promise<void>;
  cleanup: () => Promise<void>;
}

export function siteConnectorContract(name: string, setup: () => Promise<ContractHarness>) {
  describe(`${name} passes the SiteConnector contract`, () => {
    it("reports health, declares capabilities and reads pages", async () => {
      const h = await setup();
      try {
        const health = await h.connector.healthCheck();
        expect(health.ok, health.problems.join("; ")).toBe(true);
        expect(typeof h.connector.kind).toBe("string");
        expect(Object.keys(h.connector.capabilities).sort()).toEqual(
          ["changeCode", "changeContent", "changeDb", "preview", "readPage", "rollback"].sort(),
        );
        if (h.connector.capabilities.readPage) {
          const page = await h.connector.readPage(new URL(h.path, h.liveOrigin).toString());
          expect(page.html.length).toBeGreaterThan(0);
        }
      } finally {
        await h.cleanup();
      }
    });

    it("drafts without touching live, publishes, then rolls back to the original", async () => {
      const h = await setup();
      try {
        const before = await h.readLive(h.path);
        expect(before).not.toContain(h.marker);
        const preview = await h.connector.applyChange(h.change);
        expect(preview.draftRef).toBeTruthy();
        expect(await h.readLive(h.path)).not.toContain(h.marker); // drafts never reach live
        if (h.connector.capabilities.preview && preview.previewUrl) {
          // Some previews are query based (Shopify ?preview_theme_id=, WordPress ?preview=true): keep the query.
          const base = new URL(preview.previewUrl);
          const target = new URL(h.path, base);
          base.searchParams.forEach((v, k) => target.searchParams.set(k, v));
          const res = await fetch(target);
          expect(await res.text()).toContain(h.marker);
        }
        await h.approve?.(preview.draftRef);
        const live = await h.connector.publish(preview.draftRef);
        expect(live.liveRef).toBeTruthy();
        expect(await h.readLive(h.path)).toContain(h.marker);
        if (h.connector.capabilities.rollback) {
          await h.connector.rollback(live.liveRef);
          expect(await h.readLive(h.path)).not.toContain(h.marker);
        }
      } finally {
        await h.cleanup();
      }
    });
  });
}
