// Creates a signed in test user with an org and a site on the LOCAL stack and writes a Playwright
// storage state, so the self check and e2e tests can open dashboard routes.
// Usage: pnpm tsx scripts/lib/test-session.ts --base http://localhost:3000 --out .auth/owner.json
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { localSupabase } from "./local-env";

export async function createTestSession(opts: {
  base: string;
  out: string;
  email?: string;
  siteUrl?: string;
  orgName?: string;
}) {
  const l = localSupabase();
  const admin = createClient(l.apiUrl, l.serviceRoleKey, { auth: { persistSession: false } });
  const email = opts.email ?? `owner+${Date.now()}@example.com`;
  const password = `pw-${Math.random().toString(36).slice(2)}-A1`;
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);

  // Org and site through the same RPC and RLS path a real user takes.
  const user = createClient(l.apiUrl, l.anonKey, { auth: { persistSession: false } });
  await user.auth.signInWithPassword({ email, password });
  const slug = `test-${Math.random().toString(36).slice(2, 8)}`;
  const { data: orgId, error: orgErr } = await user.rpc("create_org", {
    _name: opts.orgName ?? "Studio Nord",
    _slug: slug,
  });
  if (orgErr) throw new Error(`create_org failed: ${orgErr.message}`);
  const siteUrl = opts.siteUrl ?? "https://studionord.example";
  const { data: site, error: siteErr } = await user
    .from("sites")
    .insert({
      org_id: orgId,
      url: siteUrl,
      domain: new URL(siteUrl).hostname,
      name: new URL(siteUrl).hostname,
      status: "onboarding",
    })
    .select("id")
    .single();
  if (siteErr || !site) throw new Error(`site insert failed: ${siteErr?.message}`);

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (linkErr || !link.properties?.hashed_token) throw new Error(`generateLink failed: ${linkErr?.message}`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(
    `${opts.base}/auth/confirm?token_hash=${link.properties.hashed_token}&type=magiclink&next=/app`,
  );
  await page.waitForURL(/\/agents/, { timeout: 30_000 });
  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, JSON.stringify(await ctx.storageState()));
  await browser.close();
  return {
    email,
    password,
    orgId: orgId as string,
    slug,
    siteId: site.id as string,
    userId: created.user.id,
  };
}

if (process.argv[1]?.endsWith("test-session.ts")) {
  const arg = (k: string) => {
    const i = process.argv.indexOf(`--${k}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const r = await createTestSession({
    base: arg("base") ?? "http://localhost:3000",
    out: arg("out") ?? ".auth/owner.json",
    siteUrl: arg("site"),
  });
  console.info(JSON.stringify({ slug: r.slug, siteId: r.siteId, base: `/${r.slug}/sites/${r.siteId}` }));
}
