// P7 growth slice, Ledger (R019, R020, T04): facts read from stored page snapshots become unconfirmed
// suggestions, disagreements become fact conflicts, and changing a confirmed phone number updates the site's
// source through a pull request on the mock platform (mock GitHub + mock Vercel, port 4740).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMockPlatforms, mockPlatform } from "../../apps/worker/src/ship/platform";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

const PORT = 4740;
let A: TestTenant;
let origin: string;

const page = (body: string) =>
  `<!doctype html><html lang="en"><head><title>Studio Nord</title></head><body><main>${body}</main></body></html>`;

async function seedPage(path: string, html: string) {
  const a = admin();
  const url = `${origin}${path}`;
  const { data: p, error } = await a
    .from("pages")
    .insert({ site_id: A.siteId, url, path, status_code: 200 })
    .select("id")
    .single();
  if (error) throw error;
  const file = `${A.siteId}/p7-growth/${p.id}.html`;
  const up = await a.storage
    .from("snapshots")
    .upload(file, html, { contentType: "text/html; charset=utf-8", upsert: true });
  if (up.error) throw up.error;
  await a.from("page_snapshots").insert({
    site_id: A.siteId,
    page_id: p.id,
    ua: "human",
    mode: "raw",
    raw_html_path: file,
    title: "Studio Nord",
  });
}

beforeAll(async () => {
  process.env.GITHUB_MOCK = "1";
  process.env.VERCEL_MOCK = "1";
  process.env.MOCK_VERCEL_PORT = String(PORT);
  A = await makeTenant("ledger");
  const platform = await mockPlatform(A.siteId);
  origin = platform.productionUrl;
  const a = admin();
  await a
    .from("sites")
    .update({ url: `${origin}/`, domain: new URL(origin).hostname, name: "Studio Nord" })
    .eq("id", A.siteId);
  await seedPage(
    "/",
    page(
      '<p>Calm interiors. Call <a href="tel:+4533123456">+45 33 12 34 56</a>.</p><p>120+ finished projects since 2012.</p>',
    ),
  );
  await seedPage(
    "/about",
    page("<p>We have finished 150+ projects for 300+ happy clients.</p><p>Write to hello@studionord.dk</p>"),
  );
  await seedPage("/contact", page("<p>Bredgade 25, 1260 Copenhagen</p><p>Phone: +45 70 00 00 00</p>"));
  await seedPage("/admin/settings", page("<p>Secret 999+ clients</p>"));
  await a.from("facts").insert([
    { site_id: A.siteId, key: "brand_name", value: "Studio Nord", confirmed: true },
    { site_id: A.siteId, key: "phone", value: "+45 33 12 34 56", confirmed: true },
    { site_id: A.siteId, key: "email", value: "studio@studionord.dk", confirmed: false },
  ]);
  // The confirmed inserts queue T04 Ledger runs with no earlier value: nothing to sync.
  await drainFor(A.siteId, ["diagnose"]);
}, 120_000);

afterAll(async () => {
  await closeMockPlatforms();
});

describe("Ledger facts and conflicts", () => {
  it("suggests unconfirmed facts from stored snapshots and never overwrites existing ones", async () => {
    await admin().rpc("request_job", { _site: A.siteId, _job_type: "ledger", _input: {} });
    await drainFor(A.siteId, ["diagnose"]);
    const { data: facts } = await admin()
      .from("facts")
      .select("key, value, confirmed, source_url")
      .eq("site_id", A.siteId);
    const byKey = new Map(facts!.map((f) => [f.key, f]));
    expect(byKey.get("phone")).toMatchObject({ value: "+45 33 12 34 56", confirmed: true });
    expect(byKey.get("email")).toMatchObject({ value: "studio@studionord.dk", confirmed: false }); // existing key kept
    expect(byKey.get("office_address")).toMatchObject({
      value: "Bredgade 25, 1260 Copenhagen",
      confirmed: false,
      source_url: `${origin}/contact`,
    });
    expect(byKey.get("clients_count")).toMatchObject({ value: 300, confirmed: false });
    expect(byKey.get("founded")).toMatchObject({ value: 2012, confirmed: false });
    expect([120, 150]).toContain(byKey.get("projects_count")!.value);
    expect(byKey.get("projects_count")!.confirmed).toBe(false);
    // The private admin page is never read.
    expect(byKey.get("clients_count")!.source_url).toBe(`${origin}/about`);
  });

  it("records conflicts with where each value was found, once per key", async () => {
    const { data: conflicts } = await admin()
      .from("fact_conflicts")
      .select("key, values, status")
      .eq("site_id", A.siteId)
      .order("key");
    const projects = conflicts!.find((c) => c.key === "projects_count")!;
    expect(projects.status).toBe("open");
    expect(projects.values).toEqual(
      expect.arrayContaining([
        { value: 120, where_found: [`${origin}/`] },
        { value: 150, where_found: [`${origin}/about`] },
      ]),
    );
    const phone = conflicts!.find((c) => c.key === "phone")!;
    expect(phone.values).toEqual(
      expect.arrayContaining([
        { value: "+45 70 00 00 00", where_found: [`${origin}/contact`] },
        { value: "+45 33 12 34 56", where_found: [`${origin}/`, "your confirmed facts"] },
      ]),
    );

    await admin().rpc("request_job", { _site: A.siteId, _job_type: "ledger", _input: {} });
    await drainFor(A.siteId, ["diagnose"]);
    const { data: again } = await admin()
      .from("fact_conflicts")
      .select("key")
      .eq("site_id", A.siteId)
      .eq("status", "open");
    expect(again!.filter((c) => c.key === "projects_count")).toHaveLength(1);
    expect(again!.filter((c) => c.key === "phone")).toHaveLength(1);
  });
});

describe("T04 fact change sync", () => {
  it("changing the confirmed phone opens a PR that updates index.html", async () => {
    const platform = await mockPlatform(A.siteId);
    const main = platform.mockGitHub.main;
    const index = (await platform.github.readFile(platform.repo, "index.html", main))!;
    await platform.github.commitFiles(platform.repo, main, "Add the phone number", [
      {
        path: "index.html",
        content: index.replace(
          "</main>",
          '<p>Call us on <a href="tel:+4533123456">+45 33 12 34 56</a></p>\n    </main>',
        ),
      },
    ]);

    const { error } = await admin()
      .from("facts")
      .update({ value: "+45 70 20 30 40" })
      .eq("site_id", A.siteId)
      .eq("key", "phone");
    expect(error).toBeNull();
    await drainFor(A.siteId, ["diagnose"]);

    const { data: fix } = await admin()
      .from("fixes")
      .select("*")
      .eq("site_id", A.siteId)
      .eq("agent", "Ledger")
      .single();
    expect(fix!.status, JSON.stringify(fix!.judge_report?.summaryPlain)).toBe("awaiting_approval");
    expect(fix!.tier).toBe("amber");
    expect(fix!.pr_url).toMatch(/\/pull\/\d+$/);
    expect(fix!.title_plain).toBe("Update your phone to +45 70 20 30 40");
    const pr = await platform.github.getPullRequest(platform.repo, Number(fix!.payload.draftRef));
    const changed = (await platform.github.readFile(platform.repo, "index.html", pr.head))!;
    expect(changed).toContain('<a href="tel:+4570203040">+45 70 20 30 40</a>');
    expect(changed).not.toContain("33 12 34 56");
    const { data: approval } = await admin()
      .from("approvals")
      .select("status")
      .eq("fix_id", fix!.id)
      .single();
    expect(approval!.status).toBe("pending");

    const { data: events } = await admin()
      .from("events")
      .select("type, processed, payload")
      .eq("site_id", A.siteId)
      .in("type", ["fact_changed", "profile_update_needed"]);
    expect(events!.filter((e) => e.type === "fact_changed").every((e) => e.processed)).toBe(true);
    expect(events!.find((e) => e.type === "profile_update_needed")!.payload).toMatchObject({
      key: "phone",
      old_value: "+45 33 12 34 56",
      value: "+45 70 20 30 40",
    });
  }, 180_000);
});
