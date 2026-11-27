import { expect, test } from "@playwright/test";
import pg from "pg";
import { startFixtureSite, type FixtureSite } from "../scripts/fixture-site";
import { localSupabase } from "../scripts/lib/local-env";
import { adminClient, signInFresh } from "./helpers";

// P9 acceptance (spec section 25): a brand new org starts with only a URL, sees the scan, skips keys, confirms
// facts and turns autopilot on without help.

// Server actions revalidate the step and, under E2E_DEV, may compile on first use.
const settled = expect.configure({ timeout: 30_000 });

let site: FixtureSite;

test.beforeAll(async () => {
  site = await startFixtureSite(4603);
});

test.afterAll(async () => {
  const closed = Promise.withResolvers<void>();
  site.server.close(() => closed.resolve());
  await closed.promise;
});

test("a brand new user goes from a URL to autopilot on", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = adminClient();

  // A visitor arriving from the free scan CTA does not retype the address.
  const { data: scan } = await admin
    .from("free_scans")
    .insert({ url: `${site.origin}/`, ip_hash: "e2e-p9", status: "succeeded" })
    .select("id")
    .single();
  await signInFresh(page);
  await settled(page).toHaveURL(/\/onboarding$/);
  await page.goto(`/onboarding?scan=${scan!.id}`);
  await expect(page.getByLabel("Website address")).toHaveValue(`${site.origin}/`);
  await expect(page.getByText("We filled in the site from your free scan.")).toBeVisible();

  // Step 1: only the URL.
  await page.getByRole("button", { name: "Start the free scan" }).click();
  // Under E2E_DEV the first visit compiles the wizard routes, so allow for that.
  await expect(page).toHaveURL(/\/onboarding\/[a-z0-9-]+\/[0-9a-f-]{36}\/2$/, { timeout: 120_000 });
  const [, , orgSlug, siteId] = new URL(page.url()).pathname.split("/");

  // Step 2: live agents, then scores.
  for (const agent of ["Scout", "Lens", "Doctor"])
    await expect(page.locator(`[data-agent="${agent}"]`)).toBeVisible();
  await expect(page.locator('[data-score="bot_readability"]')).toBeVisible({ timeout: 200_000 });
  await expect(page.locator('[data-score="site_health"]')).toContainText("%");
  await expect(page.locator('[data-score="issues"]')).toBeVisible();
  const { data: progress } = await admin.from("sites").select("onboarding_step").eq("id", siteId!).single();
  expect(progress!.onboarding_step).toBe(2);
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: confirm the detected stack.
  await settled(page).toHaveURL(/\/3$/);
  await expect(page.getByRole("heading", { name: "Stack detected" })).toBeVisible();
  const confirm = page.getByRole("button", { name: "This is right" });
  if (await confirm.isVisible()) {
    await confirm.click();
    await settled(page.getByText("Confirmed by you")).toBeVisible();
  }
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 4: every key card shows what it unlocks; skipping all of them is fine.
  await settled(page).toHaveURL(/\/4$/);
  for (const key of ["github", "vercel", "cms", "database", "gsc", "ga4", "bing", "gbp", "edge"])
    await expect(page.locator(`[data-key="${key}"]`)).toContainText("Unlocks:");
  await page.locator('[data-key="github"]').getByRole("button", { name: "Set up..." }).click();
  await expect(page).toHaveURL(/\?key=github$/);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 5: Ledger's suggestion is confirmed, one fact is typed in, the approver is saved.
  await settled(page).toHaveURL(/\/5$/);
  await admin.from("facts").upsert(
    {
      site_id: siteId,
      key: "phone",
      value: "+45 31 22 40 10",
      source_url: `${site.origin}/contact`,
      confirmed: false,
    },
    { onConflict: "site_id,key" },
  );
  await page.reload();
  const phone = page.getByRole("switch", { name: "Confirm Phone" });
  await expect(phone).toHaveAttribute("aria-checked", "false");
  await phone.click();
  await settled(phone).toHaveAttribute("aria-checked", "true");
  await page.getByLabel("Fact", { exact: true }).fill("Opening hours");
  await page.getByLabel("Value").fill("Mon to Fri, 9 to 17");
  await page.getByRole("button", { name: "Add fact" }).click();
  await settled(page.locator('[data-fact="opening_hours"]')).toContainText("Mon to Fri, 9 to 17");
  await page.getByRole("button", { name: "Save approver" }).click();
  await settled(page.getByText(/will approve Amber and Red changes/)).toBeVisible();
  await expect
    .poll(async () => {
      const { data } = await admin.from("facts").select("key, confirmed").eq("site_id", siteId!).order("key");
      return data;
    })
    .toEqual([
      { key: "opening_hours", confirmed: true },
      { key: "phone", confirmed: true },
    ]);
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 6: the baseline is the scan's scores, and the first AI panel is queued once.
  await settled(page).toHaveURL(/\/6$/);
  await expect(page.locator('[data-baseline="site_health"]')).toContainText("%");
  const { count: panels } = await admin
    .from("agent_runs")
    .select("id", { count: "exact", head: true })
    .eq("site_id", siteId!)
    .eq("job_type", "oracle_panel");
  expect(panels).toBe(1);
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 7: the first fixes and the month one approval rule.
  await settled(page).toHaveURL(/\/7$/);
  await expect(page.getByRole("heading", { name: "Month one: every change waits for you" })).toBeVisible();
  await expect(page.locator("[data-issue]").first()).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 8: autopilot on, then the Agent Floor.
  await settled(page).toHaveURL(/\/8$/);
  await page.getByRole("button", { name: "Turn autopilot on" }).click();
  await settled(page.getByRole("heading", { name: "Autopilot is on" })).toBeVisible();
  const { data: done } = await admin
    .from("sites")
    .select("autopilot_enabled, status, onboarding_step, onboarding_done_at")
    .eq("id", siteId!)
    .single();
  expect(done).toMatchObject({ autopilot_enabled: true, status: "autopilot", onboarding_step: 8 });
  expect(done!.onboarding_done_at).not.toBeNull();
  await page.getByRole("link", { name: "Open the Agent Floor" }).click();
  await settled(page).toHaveURL(new RegExp(`/${orgSlug}/sites/${siteId}/agents$`));
  await settled(page.getByText("Autopilot on").first()).toBeVisible();
});

test("keys go to the vault and the database map ends in least privilege SQL", async ({ page }) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  // A tiny "client" content database: a schema in the LOCAL stack's Postgres with one blog table.
  const { dbUrl } = localSupabase();
  const db = new pg.Client({ connectionString: dbUrl });
  await db.connect();
  await db.query(
    "create schema if not exists e2e_cms; create table if not exists e2e_cms.posts (id uuid primary key default gen_random_uuid(), slug text, title text, published boolean default false)",
  );
  await db.end();

  await signInFresh(page);
  await settled(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("Website address").fill(site.origin);
  await page.getByRole("button", { name: "Start the free scan" }).click();
  await expect(page).toHaveURL(/\/2$/, { timeout: 120_000 });
  const [, , , siteId] = new URL(page.url()).pathname.split("/");
  const base = new URL(page.url()).pathname.replace(/\/2$/, "");
  await admin.from("sites").update({ onboarding_step: 4 }).eq("id", siteId!);

  // Vercel: token into Vault, only its id and the project on the connection, never back to the browser.
  const token = `vercel-e2e-${Date.now()}`;
  await page.goto(`${base}/4?key=vercel`);
  await page.getByLabel("Vercel token").fill(token);
  await page.getByLabel("Project id").fill("prj_e2e");
  await page.getByRole("button", { name: "Save key" }).click();
  await settled(page.locator('[data-key="vercel"]')).toContainText("Connected");
  expect(await page.content()).not.toContain(token);
  const { data: vercel } = await admin
    .from("connections")
    .select("status, meta, vault_secret_id")
    .eq("site_id", siteId!)
    .eq("type", "vercel")
    .single();
  expect(vercel).toMatchObject({ status: "connected", meta: { project_id: "prj_e2e" } });
  const { data: stored } = await admin.rpc("read_secret", { _id: vercel!.vault_secret_id });
  expect(stored).toBe(token);

  // Search Console: "I added it" waits for Radar to verify.
  await page.goto(`${base}/4?key=gsc`);
  const added = page.getByRole("button", { name: "I added it" });
  if (await added.isVisible()) {
    await added.click();
    await settled(page.locator('[data-key="gsc"]')).toContainText("Connecting");
  } else await expect(page.getByText("Our Google service account is not set up yet")).toBeVisible();

  // Database: map first, write later.
  await page.goto(`${base}/4?key=database`);
  await page.getByLabel("Connection string").fill(dbUrl);
  await page.getByLabel("Schemas").fill("e2e_cms");
  await page.getByRole("button", { name: "Store and read tables" }).click();
  await settled(page.getByText("e2e_cms.posts")).toBeVisible();
  await expect(page.getByLabel("What e2e_cms.posts holds")).toHaveValue("content");
  await page.getByRole("button", { name: "Confirm this map" }).click();
  await settled(page.locator("pre")).toContainText('grant select, insert, update on "e2e_cms"."posts"');
  const { data: map } = await admin
    .from("db_table_map")
    .select("table_name, label, confirmed, meta")
    .eq("site_id", siteId!);
  expect(map).toEqual([
    {
      table_name: "e2e_cms.posts",
      label: "content",
      confirmed: true,
      meta: { key: "id", publishColumn: "published", slugColumn: "slug" },
    },
  ]);
  const { data: conn } = await admin
    .from("connections")
    .select("status, vault_secret_id")
    .eq("site_id", siteId!)
    .eq("type", "database")
    .single();
  expect(conn!.status).toBe("connected");
  expect(conn!.vault_secret_id).toBeTruthy();
});
