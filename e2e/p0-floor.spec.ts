import { expect, test } from "@playwright/test";
import { startFixtureSite, type FixtureSite } from "../scripts/fixture-site";
import { signInFresh } from "./helpers";

let site: FixtureSite;
test.beforeAll(async () => {
  site = await startFixtureSite(4613);
});
test.afterAll(async () => {
  const closed = Promise.withResolvers<void>();
  site.server.close(() => closed.resolve());
  await closed.promise;
});

test("sign in, create a workspace, and watch a test job move live on the Agent Floor", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/app");
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await signInFresh(page);
  await expect(page).toHaveURL(/\/onboarding/);
  // Step 1 of the wizard creates the workspace and the site from just the address.
  await page.getByLabel("Business name").fill("Studio Nord");
  await page.getByLabel("Website address").fill(`${site.origin}/`);
  await page.getByRole("button", { name: "Start the free scan" }).click();
  await expect(page).toHaveURL(/\/onboarding\/[a-z0-9-]+\/[0-9a-f-]{36}\/2$/, { timeout: 60_000 });
  const [, , orgSlug, siteId] = new URL(page.url()).pathname.split("/");
  await page.goto(`/${orgSlug}/sites/${siteId}/agents`);

  // The first full scan of the small fixture site runs; the floor shows every agent live while it does.
  const conductor = page.locator('[data-agent="Conductor"]').first();
  await expect(conductor).toBeVisible();
  await expect(page.getByText(/^Live\./)).toBeVisible({ timeout: 15_000 });
  await expect(conductor).not.toHaveAttribute("data-state", /queued|thinking|working/, { timeout: 150_000 });

  await page.getByRole("button", { name: "Run test job" }).click();
  await expect(conductor).toHaveAttribute("data-state", /queued|thinking|working/, { timeout: 15_000 });
  await expect(page.locator('[data-agent="Scout"]').first()).toHaveAttribute("data-state", "working", {
    timeout: 20_000,
  });
  await expect(conductor).toHaveAttribute("data-state", "done", { timeout: 30_000 });
  await expect(page.getByText("Conductor handed the test job to Scout").first()).toBeAttached();
});
