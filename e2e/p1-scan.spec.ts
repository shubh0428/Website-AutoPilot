import { expect, test } from "@playwright/test";
import { startFixtureSite, type FixtureSite } from "../scripts/fixture-site";
import { adminClient } from "./helpers";

let site: FixtureSite;

test.beforeAll(async () => {
  site = await startFixtureSite(4602);
  // Earlier local runs count toward this machine's 5 free scans a day; the LOCAL database only.
  await adminClient().from("free_scans").delete().like("url", "http://localhost:%");
});

test.afterAll(async () => {
  const closed = Promise.withResolvers<void>();
  site.server.close(() => closed.resolve());
  await closed.promise;
});

test("the scan API explains a bad address in plain English", async ({ request }) => {
  const res = await request.post("/api/scan", { data: { url: "not a website" } });
  expect(res.status()).toBe(400);
  const body = (await res.json()) as { error?: string };
  expect(body.error).toMatch(/website address/);
});

test("free scan of the fixture site: live agents, then scores, issues with evidence and the lead form", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto("/scan");
  await page.getByLabel("Website address").fill(site.origin);
  await page.getByRole("button", { name: "Scan my site" }).click();
  await expect(page).toHaveURL(/\/scan\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  const scanId = page.url().split("/").pop()!;

  for (const agent of ["Scout", "Lens", "Oracle", "Doctor"])
    await expect(page.locator(`[data-agent="${agent}"]`)).toBeVisible();

  await expect(page.locator('[data-score="bot_readability"]')).toBeVisible({ timeout: 150_000 });
  await expect(page.getByRole("heading", { name: "Bot Readability" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Site Health" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What bots see" })).toBeVisible();
  await expect(page.locator("[data-issue]").nth(2)).toBeVisible();
  await expect(
    page
      .locator("[data-issue]")
      .filter({ hasText: /not found|private|admin/i })
      .first(),
  ).toBeAttached();
  await expect(
    page.getByRole("link", { name: "Connect your site to fix this automatically" }),
  ).toHaveAttribute("href", `/sign-in?next=${encodeURIComponent(`/onboarding?scan=${scanId}`)}`);

  // Private pages are reported, never opened.
  const adminHits = site.hits.filter((h) => h.slice(h.lastIndexOf("|") + 1).startsWith("/admin"));
  expect(adminHits).toEqual([]);

  await page.getByLabel("Work email").fill("owner@studionord.example");
  await page.getByRole("button", { name: "Email me the full report" }).click();
  await expect(page.getByText("We saved your email.")).toBeVisible();
  const { data } = await adminClient()
    .from("free_scans")
    .select("email, lead_created")
    .eq("id", scanId)
    .single();
  expect(data).toEqual({ email: "owner@studionord.example", lead_created: true });
});
