import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { siteConnectorContract } from "../contract.testkit";
import { SHOPIFY_API_VERSION, SHOPIFY_SCOPES, ShopifyConnector, type ShopifyPayload } from "./connector";
import { ShopifySandbox } from "./sandbox";

const MARKER = "Free delivery across Norway";

function change(payload: ShopifyPayload): ChangeRequest {
  return {
    siteId: "s1",
    issueId: "i1",
    agent: "Scribe",
    tier: "green",
    titlePlain: "Tell shoppers about free delivery",
    whyPlain: "Shoppers could not find delivery terms on product pages.",
    evidence: { urls: ["https://shop.studionord.example/products/oak-chair"], verified: true },
    kind: payload.action === "theme_files" ? "code" : "content",
    payload,
  };
}

async function harness(fetchImpl?: typeof fetch) {
  const sandbox = new ShopifySandbox();
  const product = sandbox.addProduct({
    handle: "oak-chair",
    title: "Oak chair",
    descriptionHtml: "<p>Solid oak.</p>",
    seo: { title: "Oak chair | Studio Nord", description: "A solid oak chair." },
  });
  const origin = await sandbox.start();
  const connector = new ShopifyConnector({
    shop: "studio-nord.myshopify.com",
    accessToken: sandbox.accessToken,
    adminOrigin: origin,
    storefrontOrigin: origin,
    fetchImpl,
    pollMs: 1,
  });
  const readLive = async (path: string) => (await fetch(new URL(path, origin))).text();
  return { sandbox, product, origin, connector, readLive };
}

function themeChange(sandbox: ShopifySandbox): ChangeRequest {
  const layout = sandbox.mainTheme().files.get("layout/theme.liquid")!;
  return change({
    action: "theme_files",
    files: [
      {
        filename: "layout/theme.liquid",
        content: layout.replace("</main>", `</main><footer>${MARKER}</footer>`),
      },
    ],
  });
}

siteConnectorContract("Shopify (sandbox)", async () => {
  const h = await harness();
  return {
    connector: h.connector,
    change: themeChange(h.sandbox),
    path: "/products/oak-chair",
    marker: MARKER,
    liveOrigin: h.origin,
    readLive: h.readLive,
    cleanup: () => h.sandbox.close(),
  };
});

describe("Shopify connector", () => {
  it("asks only for product, content and theme scopes", () => {
    expect([...SHOPIFY_SCOPES].sort()).toEqual(
      [
        "read_content",
        "read_products",
        "read_themes",
        "write_content",
        "write_products",
        "write_themes",
      ].sort(),
    );
    expect(SHOPIFY_SCOPES.some((s) => /customer|order|user/.test(s))).toBe(false);
  });

  it("sends the access token header to the versioned Admin GraphQL endpoint", async () => {
    const seen: { url: string; token: string | null }[] = [];
    const recording: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), token: new Headers(init?.headers).get("x-shopify-access-token") });
      return fetch(input, init);
    };
    const h = await harness(recording);
    try {
      expect((await h.connector.healthCheck()).ok).toBe(true);
      expect(seen).toEqual([
        { url: `${h.origin}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, token: h.sandbox.accessToken },
      ]);
      const bad = new ShopifyConnector({
        shop: "studio-nord.myshopify.com",
        accessToken: "wrong",
        adminOrigin: h.origin,
      });
      expect((await bad.healthCheck()).problems.join(" ")).toContain("Reconnect the Shopify app");
    } finally {
      await h.sandbox.close();
    }
  });

  it("flags missing scopes and scopes it must not hold", async () => {
    const h = await harness();
    try {
      h.sandbox.grantedScopes = [
        "read_products",
        "write_products",
        "read_content",
        "write_content",
        "read_themes",
        "read_orders",
      ];
      const health = await h.connector.healthCheck();
      expect(health.ok).toBe(false);
      expect(health.problems.join(" ")).toContain("missing these scopes: write_themes");
      expect(health.problems.join(" ")).toContain("must not have: read_orders");
    } finally {
      await h.sandbox.close();
    }
  });

  it("edits a duplicated theme, publishes it and republishes the previous main theme on rollback", async () => {
    const h = await harness();
    try {
      const original = h.sandbox.mainTheme();
      const originalLayout = original.files.get("layout/theme.liquid");
      const draft = await h.connector.applyChange(themeChange(h.sandbox));
      // The copy reports processing once, so the connector polls until it is done before writing files.
      expect(h.sandbox.operations).toEqual([
        "MainTheme",
        "ThemeDuplicate",
        "ThemeStatus",
        "ThemeStatus",
        "ThemeFilesUpsert",
      ]);
      expect(draft.previewUrl).toMatch(new RegExp(`^${h.origin}/\\?preview_theme_id=\\d+$`));
      expect(h.sandbox.mainTheme().id).toBe(original.id);
      expect(original.files.get("layout/theme.liquid")).toBe(originalLayout);

      const live = await h.connector.publish(draft.draftRef);
      expect(h.sandbox.mainTheme().id).not.toBe(original.id);
      expect(await h.readLive("/products/oak-chair")).toContain(MARKER);

      await h.connector.rollback(live.liveRef);
      expect(h.sandbox.mainTheme().id).toBe(original.id);
      expect(original.files.get("layout/theme.liquid")).toBe(originalLayout);
      expect(await h.readLive("/products/oak-chair")).not.toContain(MARKER);
    } finally {
      await h.sandbox.close();
    }
  });

  it("refuses to publish a theme draft after the live theme changed", async () => {
    const h = await harness();
    try {
      const draft = await h.connector.applyChange(themeChange(h.sandbox));
      const other = await h.connector.applyChange(themeChange(h.sandbox));
      await h.connector.publish(other.draftRef);
      await expect(h.connector.publish(draft.draftRef)).rejects.toThrow("live Shopify theme changed");
    } finally {
      await h.sandbox.close();
    }
  });

  it("holds product changes until publish and restores the previous values on rollback", async () => {
    const h = await harness();
    try {
      const draft = await h.connector.applyChange(
        change({
          action: "product",
          productId: h.product.id,
          seo: { title: "Solid oak dining chair | Studio Nord" },
          descriptionHtml: "<p>Solid oak, made in Oslo.</p>",
          jsonLd: { "@context": "https://schema.org", "@type": "Product", name: "Oak chair" },
        }),
      );
      expect(h.sandbox.operations).toEqual(["ProductSnapshot"]);
      expect(await h.readLive("/products/oak-chair")).not.toContain("made in Oslo");

      const live = await h.connector.publish(draft.draftRef);
      expect(live.url).toBe(`${h.origin}/products/oak-chair`);
      const page = await h.readLive("/products/oak-chair");
      expect(page).toContain("<title>Solid oak dining chair | Studio Nord</title>");
      expect(page).toContain("made in Oslo");
      expect(page).toContain('"@type":"Product"');
      expect(page).toContain("A solid oak chair.");

      await h.connector.rollback(live.liveRef);
      expect(h.product.seo).toEqual({ title: "Oak chair | Studio Nord", description: "A solid oak chair." });
      expect(h.product.descriptionHtml).toBe("<p>Solid oak.</p>");
      expect(h.product.metafields.size).toBe(0);
    } finally {
      await h.sandbox.close();
    }
  });

  it("creates pages unpublished, publishes them and unpublishes on rollback", async () => {
    const h = await harness();
    try {
      const draft = await h.connector.applyChange(
        change({ action: "page_create", title: "Delivery", body: `<p>${MARKER}.</p>` }),
      );
      expect(await h.readLive("/pages/delivery")).not.toContain(MARKER);
      const live = await h.connector.publish(draft.draftRef);
      expect(live.url).toBe(`${h.origin}/pages/delivery`);
      expect(await h.readLive("/pages/delivery")).toContain(MARKER);
      await h.connector.rollback(live.liveRef);
      expect(await h.readLive("/pages/delivery")).not.toContain(MARKER);
      expect(h.sandbox.pages.size).toBe(1);
    } finally {
      await h.sandbox.close();
    }
  });
});
