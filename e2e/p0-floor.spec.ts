import { expect, test } from "@playwright/test";
import { signInFresh } from "./helpers";

test("sign in, create a workspace, and watch a test job move live on the Agent Floor", async ({ page }) => {
  await page.goto("/app");
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await signInFresh(page);
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByLabel("Workspace name").fill("Studio Nord");
  await page.getByLabel("Website address").fill("studionord.example");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/agents$/);

  const conductor = page.locator('[data-agent="Conductor"]').first();
  await expect(conductor).toHaveAttribute("data-state", "idle");
  await expect(page.getByText(/^Live\./)).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Run test job" }).click();
  await expect(conductor).toHaveAttribute("data-state", /queued|thinking|working/, { timeout: 15_000 });
  await expect(page.locator('[data-agent="Scout"]').first()).toHaveAttribute("data-state", "working", {
    timeout: 20_000,
  });
  await expect(conductor).toHaveAttribute("data-state", "done", { timeout: 30_000 });
  await expect(page.getByText("Conductor handed the test job to Scout").first()).toBeAttached();
});
