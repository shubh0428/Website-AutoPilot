// Makes sure the LOCAL demo owner, the "Studio Nord" workspace and its demo site exist, and records their
// ids in .demo/state.json (ids only, no secrets). Safe to run again: it reuses what is already there.
// The demo site's address is the local mock Vercel production server (scripts/demo-up.sh starts it).
import { admin, DEMO_EMAIL, DEMO_ORG, DEMO_SITE_URL, ownerClient, readState, writeState } from "./lib";

async function findUser(): Promise<string | null> {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const hit = data.users.find((u) => u.email === DEMO_EMAIL);
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

export async function ensureAccount() {
  let userId = await findUser();
  if (!userId) {
    const { data, error } = await admin.auth.admin.createUser({ email: DEMO_EMAIL, email_confirm: true });
    if (error || !data.user) throw new Error(`Could not create the demo owner: ${error?.message}`);
    userId = data.user.id;
  }
  const owner = await ownerClient(userId);

  let { data: org } = await admin.from("orgs").select("id, slug").eq("slug", DEMO_ORG.slug).maybeSingle();
  if (!org) {
    const { data: orgId, error } = await owner.rpc("create_org", {
      _name: DEMO_ORG.name,
      _slug: DEMO_ORG.slug,
    });
    if (error) throw new Error(`Could not create the demo workspace: ${error.message}`);
    org = { id: orgId as string, slug: DEMO_ORG.slug };
  }

  let { data: site } = await admin
    .from("sites")
    .select("id")
    .eq("org_id", org.id)
    .eq("url", DEMO_SITE_URL)
    .maybeSingle();
  if (!site) {
    const { data, error } = await owner
      .from("sites")
      .insert({
        org_id: org.id,
        url: DEMO_SITE_URL,
        domain: "127.0.0.1",
        name: "Studio Nord",
        status: "onboarding",
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`Could not create the demo site: ${error?.message}`);
    site = data;
    await admin
      .from("sites")
      .update({ onboarding_step: 8, onboarding_done_at: new Date().toISOString() })
      .eq("id", site.id);
  }

  const prev = readState();
  const state = {
    orgId: org.id,
    slug: org.slug,
    siteId: site.id as string,
    userId,
    seeded: prev?.siteId === site.id ? prev.seeded : false,
  };
  writeState(state);
  return state;
}

if (process.argv[1]?.endsWith("account.ts")) {
  const s = await ensureAccount();
  console.info(`DEMO_SITE_ID=${s.siteId}`);
}
