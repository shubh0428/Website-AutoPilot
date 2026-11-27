// P0 acceptance: RLS proves one org cannot read or change another org's rows, on every tenant table.
import { beforeAll, describe, expect, it } from "vitest";
import { admin, anon, makeTenant, sql, type TestTenant } from "./helpers";

let A: TestTenant;
let B: TestTenant;

/** One row in every tenant table for a site, written with the service role like the worker does. */
async function fillTenantTables(siteId: string) {
  const a = admin();
  const one = async (table: string, row: Record<string, unknown>) => {
    const { data, error } = await a
      .from(table)
      .insert({ site_id: siteId, ...row })
      .select("id")
      .single();
    if (error) throw new Error(`${table}: ${error.message}`);
    return data.id as string;
  };
  const tag = Math.random().toString(36).slice(2, 8);
  const crawlId = await one("crawls", { kind: "full" });
  const pageId = await one("pages", { url: `https://x.example/${tag}`, path: `/${tag}` });
  const issueId = await one("issues", {
    rule_id: "R001",
    fingerprint: tag,
    severity: "low",
    title_plain: "t",
    owner_agent: "Lens",
  });
  const fixId = await one("fixes", { issue_id: issueId, agent: "Marker", tier: "green", mode: "github" });
  const deployId = await one("deploys", { fix_id: fixId, provider: "vercel" });
  const panelId = await one("prompt_panels", { name: "p" });
  const promptId = await one("prompts", { panel_id: panelId, text: "q", intent: "brand" });
  await Promise.all([
    one("site_stack", {}),
    one("connections", { type: "github" }),
    one("db_table_map", { table_name: "posts", label: "content" }),
    one("brand_kits", {}),
    one("facts", { key: "phone", value: "123" }),
    one("fact_conflicts", { key: "team_size", values: [] }),
    one("competitors", { name: "c", domain: `${tag}.example` }),
    one("page_snapshots", { page_id: pageId, crawl_id: crawlId, ua: "human" }),
    one("links", { crawl_id: crawlId, from_page_id: pageId, to_url: "https://x.example/", internal: true }),
    one("embeddings", { page_id: pageId, chunk: "c", embedding: `[${Array(1536).fill(0).join(",")}]` }),
    one("approvals", { fix_id: fixId }),
    one("rollbacks", { deploy_id: deployId, reason: "r", triggered_by: "user" }),
    one("db_write_batches", { fix_id: fixId, table_name: "posts", snapshot_path: "x" }),
    one("gsc_daily", { date: "2026-11-01" }),
    one("url_inspections", { url: "https://x.example/" }),
    one("indexnow_pings", { urls: ["https://x.example/"], status: "ok" }),
    one("ga4_daily", { date: "2026-11-01", channel: "ai_assistants" }),
    one("ai_runs", { prompt_id: promptId, assistant: "openai" }),
    one("source_map", { domain: "bayut.com" }),
    one("rank_daily", { keyword: "k", date: "2026-11-01" }),
    one("content_calendar", { topic: "t" }),
    one("reviews", { platform: "google" }),
    one("mentions", { url: `https://news.example/${tag}` }),
    one("experiments", { kind: "title" }),
    one("agent_runs", { agent: "Scout", job_type: "full_scan" }),
    one("agent_events", { agent: "Scout", kind: "status", message_plain: "m" }),
    one("scores_daily", { date: "2026-11-01" }),
    one("reports", { period_start: "2026-11-01", period_end: "2026-11-07" }),
    one("audit_log", { actor: "Scout", action: "test" }),
    one("events", { source: "user", type: "test" }),
    one("site_locks", { holder: "h", locked_until: new Date().toISOString() }).catch(() => undefined),
  ]);
}

beforeAll(async () => {
  A = await makeTenant("alpha");
  B = await makeTenant("bravo");
  await fillTenantTables(A.siteId);
  await fillTenantTables(B.siteId);
});

describe("RLS", () => {
  it("is enabled on every table in the public schema", async () => {
    const rows = await sql<{ tablename: string; rowsecurity: boolean }>(
      "select tablename, rowsecurity from pg_tables where schemaname = 'public'",
    );
    expect(rows.length).toBeGreaterThan(40);
    const off = rows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
    expect(off).toEqual([]);
  });

  it("one org cannot read another org's rows in any tenant table", async () => {
    const tables = await sql<{ table_name: string }>(
      "select table_name from information_schema.columns where table_schema = 'public' and column_name = 'org_id' and table_name not in ('org_members') group by table_name",
    );
    expect(tables.length).toBeGreaterThan(35);
    for (const { table_name } of tables) {
      for (const [me, other] of [
        [A, B],
        [B, A],
      ] as const) {
        const { data, error } = await me.client.from(table_name).select("org_id");
        expect(error, `${table_name}: ${error?.message}`).toBeNull();
        const leaked = (data ?? []).filter((r: { org_id: string }) => r.org_id === other.orgId);
        expect(leaked, `${table_name} leaked rows to another org`).toHaveLength(0);
      }
    }
    // Sanity: each user does see their own data.
    const { data: own } = await A.client.from("issues").select("id").eq("site_id", A.siteId);
    expect(own?.length).toBeGreaterThan(0);
  });

  it("orgs, members and sites are isolated", async () => {
    const { data: orgs } = await A.client.from("orgs").select("id");
    expect(orgs?.map((o) => o.id)).toEqual([A.orgId]);
    const { data: sites } = await A.client.from("sites").select("id");
    expect(sites?.map((s) => s.id)).toEqual([A.siteId]);
    const { data: members } = await A.client.from("org_members").select("org_id");
    expect(new Set(members?.map((m) => m.org_id))).toEqual(new Set([A.orgId]));
  });

  it("anonymous visitors read nothing tenant scoped", async () => {
    const c = anon();
    for (const t of ["orgs", "sites", "issues", "agent_events", "facts", "free_scans"]) {
      const { data } = await c.from(t).select("id");
      expect(data ?? [], t).toHaveLength(0);
    }
    const { data: rules } = await c.from("rules").select("id");
    expect(rules?.length).toBe(32);
  });

  it("one org cannot write into another org", async () => {
    const upd = await A.client.from("sites").update({ name: "hacked" }).eq("id", B.siteId).select("id");
    expect(upd.data ?? []).toHaveLength(0);
    const ins = await A.client
      .from("facts")
      .insert({ site_id: B.siteId, org_id: B.orgId, key: "x", value: 1 });
    expect(ins.error).not.toBeNull();
    const sneaky = await A.client
      .from("facts")
      .insert({ site_id: B.siteId, org_id: A.orgId, key: "y", value: 1 });
    expect(sneaky.error).not.toBeNull();
    const job = await A.client.rpc("request_job", { _site: B.siteId, _job_type: "demo" });
    expect(job.error).not.toBeNull();
    const kill = await A.client.rpc("set_kill_switch", { _site: B.siteId, _on: true });
    expect(kill.error).not.toBeNull();
    const { data: site } = await admin()
      .from("sites")
      .select("name, kill_switch")
      .eq("id", B.siteId)
      .single();
    expect(site).toMatchObject({ kill_switch: false });
    expect(site?.name).not.toBe("hacked");
  });

  it("signed in users cannot touch queues, events, locks or the vault directly", async () => {
    for (const [fn, args] of [
      ["read_jobs", { _queue: "scan" }],
      ["enqueue_job", { _queue: "scan", _message: {} }],
      [
        "record_agent_event",
        { _site: A.siteId, _run: null, _agent: "Scout", _kind: "status", _message: "x" },
      ],
      ["acquire_site_lock", { _site: A.siteId, _holder: "x" }],
      ["read_secret", { _id: "00000000-0000-0000-0000-000000000000" }],
    ] as const) {
      const { error } = await A.client.rpc(fn, args);
      expect(error, fn).not.toBeNull();
    }
    const ev = await A.client
      .from("agent_events")
      .insert({ site_id: A.siteId, agent: "Scout", kind: "status", message_plain: "fake" });
    expect(ev.error).not.toBeNull();
  });

  it("viewers can read but cannot change the site or start jobs", async () => {
    const V = await makeTenant("viewer", "viewer", A.orgId);
    const { data } = await V.client.from("sites").select("id");
    expect(data?.map((s) => s.id)).toContain(A.siteId);
    const upd = await V.client.from("sites").update({ name: "viewer edit" }).eq("id", A.siteId).select("id");
    expect(upd.data ?? []).toHaveLength(0);
    const job = await V.client.rpc("request_job", { _site: A.siteId, _job_type: "demo" });
    expect(job.error).not.toBeNull();
  });

  it("audit_log is insert only, even for the service role", async () => {
    const a = admin();
    const { data: row } = await a
      .from("audit_log")
      .insert({ org_id: A.orgId, actor: "test", action: "x" })
      .select("id")
      .single();
    const upd = await a.from("audit_log").update({ action: "changed" }).eq("id", row!.id);
    expect(upd.error?.message).toMatch(/insert only/);
    const del = await a.from("audit_log").delete().eq("id", row!.id);
    expect(del.error?.message).toMatch(/insert only/);
  });

  it("vault wrappers store and read secrets for the service role", async () => {
    const a = admin();
    const name = `test-secret-${Date.now()}`;
    const { data: id, error } = await a.rpc("store_secret", { _name: name, _secret: "s3cret-value" });
    expect(error).toBeNull();
    const { data: back } = await a.rpc("read_secret", { _id: id });
    expect(back).toBe("s3cret-value");
  });
});
