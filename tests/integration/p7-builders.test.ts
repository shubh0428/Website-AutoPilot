// P7 builders on the local stand in for the test site (mock GitHub + mock Vercel on port 4730, serving a copy
// of tests/fixtures/test-site with a few extra pages): Architect pages with the thin and near copy block (C02,
// R007), Architect from a database row (T03), legal pages (R028), Renderer (R001), hreflang (R010), translation
// sync stale marking and its blocked state (C15), internal links (C03, R008), outbound link repair (C12) and
// the start of a title experiment (C16). Every change goes through a pull request, the Judge and the gate.
import { cpSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setOutboundFetch } from "@autopilot/agents/build/index";
import { textHash } from "../../apps/worker/src/graphs/builders/translate";
import { closeMockPlatforms, mockPlatform } from "../../apps/worker/src/ship/platform";
import { startDbSite, type DbSite } from "../../scripts/db-site";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

const PORT = 4730;
let A: TestTenant;
let origin: string;
let siteDir: string;

const STORY = Array.from(
  { length: 60 },
  (_, n) =>
    `Room ${n} in Vesterbro uses oak, linen and soft north light, with storage ${n * 3} that hides the clutter.`,
).join(" ");
const PROCESS_TEXT = Array.from(
  { length: 12 },
  () =>
    "We measure every room, draw a calm plan, choose natural materials and manage the build until the last shelf is up.",
).join(" ");

const page = (o: {
  title: string;
  h1: string;
  body: string;
  lang?: string;
  path: string;
  description?: string;
}) => `<!doctype html>
<html${o.lang === "" ? "" : ` lang="${o.lang ?? "en"}"`}>
  <head>
    <meta charset="utf-8" />
    <title>${o.title}</title>
    <meta name="description" content="${o.description ?? "Studio Nord designs calm homes and small offices in Copenhagen with natural materials and good light."}" />
    <link rel="canonical" href="${o.path}" />
  </head>
  <body>
    <header><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/services">Services</a> <a href="/contact">Contact</a></nav></header>
    <main>
      <h1>${o.h1}</h1>
      ${o.body}
    </main>
    <footer><a href="/privacy">Privacy</a></footer>
  </body>
</html>
`;

const EXTRA: Record<string, string> = {
  "process.html": page({
    title: "Our design process | Studio Nord",
    h1: "Our design process",
    path: "/process",
    body: `<div id="app"></div><script>document.getElementById("app").innerHTML = "<p>${PROCESS_TEXT}</p>";</script>`,
  }),
  "de/index.html": page({
    title: "Studio Nord, Innenarchitektur in Kopenhagen",
    h1: "Ruhige Wohnungen in Kopenhagen",
    lang: "de",
    path: "/de",
    body: "<p>Studio Nord gestaltet ruhige Wohnungen und kleine Buros in Kopenhagen.</p>",
  }),
  "about.de.html": page({
    title: "Uber Studio Nord, Innenarchitektur",
    h1: "Uber uns",
    lang: "",
    path: "/about.de",
    body: "<p>Sechs Designer, ein ruhiges Studio in Kopenhagen.</p>",
  }),
  "guides/oak-kitchen-care.html": page({
    title: "Oak kitchen care | Studio Nord",
    h1: "How to care for an oak kitchen",
    path: "/guides/oak-kitchen-care",
    body: "<p>Oil the worktop twice a year and wipe spills quickly.</p>",
  }),
  "resources.html": page({
    title: "Resources and further reading | Studio Nord",
    h1: "Resources",
    path: "/resources",
    body: '<p>Read <a href="https://dead.example/report">the 2019 light report</a> and <a href="https://gone.example/x">this guide</a>.</p>',
  }),
  "areas/vesterbro.html": page({
    title: "Vesterbro interiors | Studio Nord",
    h1: "Vesterbro",
    path: "/areas/vesterbro",
    body: `<p>${STORY}</p>`,
  }),
};

async function issue(rule: string, pageUrl: string | null, urls: string[], title: string, owner: string) {
  const { data, error } = await admin()
    .from("issues")
    .insert({
      site_id: A.siteId,
      rule_id: rule,
      page_url: pageUrl,
      fingerprint: `${rule}:${Math.random().toString(36).slice(2)}`,
      severity: "medium",
      title_plain: title,
      evidence: { urls, verified: true },
      owner_agent: owner,
      verified: true,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

async function runFix(issueId: string) {
  await admin().rpc("request_job", { _site: A.siteId, _job_type: "fix", _input: { issue_id: issueId } });
  await drainFor(A.siteId, ["fix"]);
  const { data } = await admin()
    .from("fixes")
    .select("*")
    .eq("issue_id", issueId)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  return data!;
}

async function job(type: string, input: Record<string, unknown>, queue: string, siteId = A.siteId) {
  await admin().rpc("request_job", {
    _site: siteId,
    _job_type: type,
    _input: input,
    _idempotency_key: `${type}-${Date.now()}-${Math.random()}`,
  });
  await drainFor(siteId, [queue]);
}

/** The file content on the pull request's preview deployment. */
const preview = async (fix: { preview_url: string }, path: string) =>
  (await fetch(`${fix.preview_url}${path}`)).text();

beforeAll(async () => {
  siteDir = mkdtempSync(join(tmpdir(), "p7-builders-site-"));
  cpSync(resolve("tests/fixtures/test-site"), siteDir, { recursive: true });
  for (const [path, html] of Object.entries(EXTRA)) {
    mkdirSync(dirname(join(siteDir, path)), { recursive: true });
    writeFileSync(join(siteDir, path), html);
  }
  process.env.GITHUB_MOCK = "1";
  process.env.VERCEL_MOCK = "1";
  process.env.MOCK_VERCEL_PORT = String(PORT);
  process.env.MOCK_SITE_DIR = siteDir;
  process.env.WATCH_FIRST_DELAY_S = "3600";
  A = await makeTenant("builders");
  const platform = await mockPlatform(A.siteId);
  origin = platform.productionUrl;
  await admin()
    .from("sites")
    .update({ url: `${origin}/`, domain: new URL(origin).hostname, name: "Studio Nord" })
    .eq("id", A.siteId);
  await admin()
    .from("facts")
    .insert([
      { site_id: A.siteId, key: "brand_name", value: "Studio Nord", confirmed: true },
      { site_id: A.siteId, key: "email", value: "hello@studionord.example", confirmed: true },
      { site_id: A.siteId, key: "office_address", value: "Nyhavn 12, Copenhagen", confirmed: true },
      {
        site_id: A.siteId,
        key: "projects",
        confirmed: true,
        value: [
          { name: "Frederiksberg Villa", area: "240 m2", year: 2023, style: "Nordic modern", rooms: 7 },
          { name: "Osterbro Loft", area: "90 m2" },
          "Vesterbro Studio",
          {
            name: "Vesterbro Corner",
            description: STORY,
            area: "75 m2",
            year: 2022,
            style: "Soft industrial",
          },
          { name: "Nyhavn Apartment", area: "120 m2", year: 2021, style: "Warm minimal" },
        ],
      },
    ]);
}, 120_000);

afterAll(async () => {
  setOutboundFetch(null);
  await closeMockPlatforms();
  rmSync(siteDir, { recursive: true, force: true });
});

describe("P7 builders", () => {
  it("Architect builds a page per project from confirmed facts and blocks thin pages and near copies (C02, R007)", async () => {
    await job("architect", {}, "fix");
    const { data: fix } = await admin()
      .from("fixes")
      .select("*")
      .eq("site_id", A.siteId)
      .eq("agent", "Architect")
      .eq("kind", "code")
      .single();
    expect(fix!.status, JSON.stringify(fix!.judge_report?.summaryPlain)).toBe("awaiting_approval");
    expect(fix!.tier).toBe("amber");
    expect(fix!.payload.files).toEqual(["projects/frederiksberg-villa.html", "sitemap.xml"]);
    const html = await preview(fix!, "/projects/frederiksberg-villa");
    expect(html).toContain("<h1>Frederiksberg Villa</h1>");
    expect(html).toContain('<tr><th scope="row">Style</th><td>Nordic modern</td></tr>');
    expect(html).toContain('"@type":"Place"');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(await preview(fix!, "/sitemap.xml")).toContain(
      `<loc>${origin}/projects/frederiksberg-villa</loc>`,
    );
    // Production is untouched until someone approves.
    expect((await fetch(`${origin}/projects/frederiksberg-villa`)).status).toBe(404);

    const { data: blocked } = await admin()
      .from("issues")
      .select("fingerprint, title_plain, evidence")
      .eq("site_id", A.siteId)
      .like("fingerprint", "R007:architect:%")
      .order("fingerprint");
    expect(blocked!.map((b) => b.fingerprint)).toEqual([
      "R007:architect:projects:osterbro-loft",
      "R007:architect:projects:vesterbro-corner",
      "R007:architect:projects:vesterbro-studio",
    ]);
    expect(blocked![0]!.title_plain).toMatch(/only 1 fact of its own/);
    expect(blocked![1]!.title_plain).toMatch(/near copy of \/areas\/vesterbro/);
    expect(blocked![1]!.evidence.numbers.similarity).toBeGreaterThan(0.8);
  }, 240_000);

  it("Architect turns a new database row into a draft page and blocks a thin row (T03)", async () => {
    const B = await makeTenant("builders-db");
    let site: DbSite | null = null;
    try {
      site = await startDbSite(process.env.SUPABASE_DB_URL!);
      const c = new pg.Client({ connectionString: site.adminUrl });
      await c.connect();
      await c.query(
        `create table ${site.schema}.projects (id serial primary key, name text not null, area text, style text, year int, city text, published boolean not null default false)`,
      );
      await c.query(
        `insert into ${site.schema}.projects (name, area, style, year, city) values ('Frederiksberg Villa', '240 m2', 'Nordic modern', 2023, 'Copenhagen'), ('Osterbro Loft', '90 m2', null, null, null)`,
      );
      await c.query(`grant select on ${site.schema}.projects to ${site.schema}_content`);
      await c.end();
      const a = admin();
      await a
        .from("sites")
        .update({ url: `${site.origin}/`, domain: "127.0.0.1", name: "Studio Nord" })
        .eq("id", B.siteId);
      const { data: secret } = await a.rpc("store_secret", {
        _name: `db-${B.siteId}`,
        _secret: site.contentUrl,
      });
      await a.from("connections").upsert(
        [
          {
            site_id: B.siteId,
            type: "database",
            status: "connected",
            vault_secret_id: secret,
            meta: { live_origin: site.origin },
          },
        ],
        { onConflict: "site_id,type" },
      );
      await a.from("db_table_map").insert([
        {
          site_id: B.siteId,
          table_name: `${site.schema}.posts`,
          label: "content",
          confirmed: true,
          meta: {
            key: "id",
            publishColumn: "published",
            slugColumn: "slug",
            urlPattern: `${site.origin}/blog/{slug}`,
          },
        },
        {
          site_id: B.siteId,
          table_name: `${site.schema}.projects`,
          label: "content",
          confirmed: true,
          meta: { key: "id", publishColumn: "published" },
        },
        { site_id: B.siteId, table_name: `${site.schema}.leads`, label: "lead", confirmed: true, meta: {} },
      ]);
      await a
        .from("facts")
        .insert({ site_id: B.siteId, key: "brand_name", value: "Studio Nord", confirmed: true });

      await job(
        "architect",
        { entity: { table: `${site.schema}.projects`, key: 1 }, trigger: "T03" },
        "fix",
        B.siteId,
      );
      const { data: fix } = await a
        .from("fixes")
        .select("*")
        .eq("site_id", B.siteId)
        .eq("agent", "Architect")
        .single();
      expect(fix).toMatchObject({ mode: "database", kind: "db_rows", status: "awaiting_approval" });
      expect(fix!.payload.urls).toEqual([`${site.origin}/blog/frederiksberg-villa`]);
      const check = new pg.Client({ connectionString: site.adminUrl });
      await check.connect();
      const rows = (
        await check.query(
          `select slug, title, body, published from ${site.schema}.posts where slug = 'frederiksberg-villa'`,
        )
      ).rows;
      await check.end();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ published: false, title: "Frederiksberg Villa | Studio Nord" });
      expect(rows[0].body).toContain('<tr><th scope="row">City</th><td>Copenhagen</td></tr>');

      await job(
        "architect",
        { entity: { table: `${site.schema}.projects`, key: 2 }, trigger: "T03" },
        "fix",
        B.siteId,
      );
      const { data: thin } = await a
        .from("issues")
        .select("title_plain")
        .eq("site_id", B.siteId)
        .eq("fingerprint", "R007:architect:projects:osterbro-loft")
        .single();
      expect(thin!.title_plain).toMatch(/only 1 fact of its own/);

      // Never reads a table that is not confirmed content.
      await job("architect", { entity: { table: `${site.schema}.leads`, key: 1 } }, "fix", B.siteId);
      const { data: card } = await a
        .from("agent_status")
        .select("state, current_task_plain")
        .eq("site_id", B.siteId)
        .eq("agent", "Architect")
        .single();
      expect(card).toMatchObject({
        state: "blocked",
        current_task_plain: "That table is not a confirmed content table, so Architect will not read it",
      });
    } finally {
      await site?.close();
    }
  }, 120_000);

  it("Architect adds terms of use from confirmed facts and links it in the footer, waiting for a person (R028)", async () => {
    const id = await issue(
      "R028",
      `${origin}/`,
      [`${origin}/`],
      "Your home page has no link to terms and conditions",
      "Architect",
    );
    const fix = await runFix(id);
    expect(fix.status, JSON.stringify(fix.judge_report?.summaryPlain)).toBe("awaiting_approval");
    expect(fix.agent).toBe("Architect");
    expect(fix.tier).toBe("red");
    expect(fix.payload.files).toEqual(["index.html", "terms.html"]);
    expect(await preview(fix, "/")).toContain('<a href="/terms">Terms</a></footer>');
    const terms = await preview(fix, "/terms");
    expect(terms).toContain("<h1>Terms of use</h1>");
    expect(terms).toContain("Studio Nord is based at Nyhavn 12, Copenhagen");
    expect(terms).toContain("mailto:hello@studionord.example");
  }, 180_000);

  it("Renderer puts script built content into the HTML (R001)", async () => {
    const id = await issue(
      "R001",
      `${origin}/process`,
      [`${origin}/process`],
      "Content only appears after JavaScript runs",
      "Renderer",
    );
    const fix = await runFix(id);
    expect(fix.status, JSON.stringify(fix.judge_report?.summaryPlain)).toBe("awaiting_approval");
    expect(fix.agent).toBe("Renderer");
    expect(fix.payload.files).toEqual(["process.html"]);
    const raw = await preview(fix, "/process");
    expect(raw).toContain(`<div id="app"><p>${PROCESS_TEXT}</p></div>`);
    expect(raw).not.toContain(".innerHTML =");
    expect(fix.after_metrics.botWords).toBeGreaterThan(fix.before_metrics.botWords);
  }, 180_000);

  it("Polyglot links the language versions with hreflang and sets html lang (R010)", async () => {
    const id = await issue(
      "R010",
      null,
      [`${origin}/about.de`],
      "1 pages do not say which language they are written in",
      "Polyglot",
    );
    const fix = await runFix(id);
    expect(fix.status, JSON.stringify(fix.judge_report?.summaryPlain)).toBe("awaiting_approval");
    expect(fix.agent).toBe("Polyglot");
    expect(fix.payload.files.slice(0, 2)).toEqual(["index.html", "about.html"]);
    expect(fix.payload.files).toEqual(expect.arrayContaining(["de/index.html", "about.de.html"]));
    const home = await preview(fix, "/");
    expect(home).toContain(`<link rel="alternate" hreflang="de" href="${origin}/de" />`);
    expect(home).toContain(`<link rel="alternate" hreflang="x-default" href="${origin}/" />`);
    const de = await preview(fix, "/about.de");
    expect(de).toContain('<html lang="de"');
    expect(de).toContain(`<link rel="alternate" hreflang="en" href="${origin}/about" />`);
  }, 240_000);

  it("Polyglot marks a changed source page stale and says it needs an AI key (C15)", async () => {
    const a = admin();
    const html = page({
      title: "About Studio Nord",
      h1: "About",
      path: "/about",
      body: "<p>Seven designers now, one calm studio.</p>",
    });
    const same = EXTRA["guides/oak-kitchen-care.html"]!;
    const snap = async (url: string, body: string) => {
      const { data: p } = await a
        .from("pages")
        .upsert({ site_id: A.siteId, url, path: new URL(url).pathname }, { onConflict: "site_id,url" })
        .select("id")
        .single();
      const path = `${A.siteId}/p7/${Math.random().toString(36).slice(2)}.html`;
      const { error } = await a.storage
        .from("snapshots")
        .upload(path, body, { contentType: "text/html", upsert: true });
      expect(error).toBeNull();
      await a.from("page_snapshots").insert({
        site_id: A.siteId,
        page_id: p!.id,
        ua: "human",
        mode: "raw",
        raw_html_path: path,
        title: "x",
      });
    };
    await snap(`${origin}/about`, html);
    await snap(`${origin}/guides/oak-kitchen-care`, same);
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await a.from("translations").insert([
      {
        site_id: A.siteId,
        source_url: `${origin}/about`,
        lang: "de",
        target_url: `${origin}/about.de`,
        source_hash: "hash-of-the-old-text",
        synced_at: twoDaysAgo,
        status: "in_sync",
      },
      {
        site_id: A.siteId,
        source_url: `${origin}/guides/oak-kitchen-care`,
        lang: "de",
        target_url: `${origin}/de/guides/oak-kitchen-care`,
        source_hash: textHash(same),
        synced_at: twoDaysAgo,
        status: "in_sync",
      },
    ]);
    await job("translate", {}, "fix");
    const { data: rows } = await a
      .from("translations")
      .select("source_url, lang, status")
      .eq("site_id", A.siteId)
      .order("source_url");
    expect(rows).toEqual(
      expect.arrayContaining([
        { source_url: `${origin}/about`, lang: "de", status: "stale" },
        { source_url: `${origin}/guides/oak-kitchen-care`, lang: "de", status: "in_sync" },
        // The language folder found in the repo is now tracked too.
        { source_url: `${origin}/`, lang: "de", status: "in_sync" },
      ]),
    );
    const { data: card } = await a
      .from("agent_status")
      .select("state, current_task_plain, blocked_by")
      .eq("site_id", A.siteId)
      .eq("agent", "Polyglot")
      .single();
    expect(card).toEqual({
      state: "blocked",
      current_task_plain: "Polyglot needs an AI key to translate",
      blocked_by: "anthropic",
    });
    const { count } = await a
      .from("fixes")
      .select("id", { count: "exact", head: true })
      .eq("site_id", A.siteId)
      .eq("agent", "Polyglot")
      .eq("kind", "code")
      .neq("title_plain", "")
      .like("title_plain", "Update the%");
    expect(count).toBe(0);
  }, 120_000);

  it("Cartographer links an orphan page from the two most related strong pages (C03, R008)", async () => {
    const url = `${origin}/guides/oak-kitchen-care`;
    const id = await issue(
      "R008",
      url,
      [url],
      "No other page on your site links to this page",
      "Cartographer",
    );
    const fix = await runFix(id);
    expect(fix.status, JSON.stringify(fix.judge_report?.summaryPlain)).toBe("awaiting_approval");
    expect(fix.agent).toBe("Cartographer");
    expect(fix.payload.files).toHaveLength(2);
    for (const file of fix.payload.files as string[]) {
      const html = await preview(fix, `/${file.replace(/(index)?\.html$/, "")}`);
      expect(html).toContain(
        '<p data-autopilot="related">Related: <a href="/guides/oak-kitchen-care">How to care for an oak kitchen</a></p>',
      );
    }
  }, 180_000);

  it("Gatekeeper repairs dead links to other websites with the Wayback copy or plain text (C12)", async () => {
    const checked: string[] = [];
    setOutboundFetch((async (u: string | URL | Request) => {
      const url = String(u);
      checked.push(url);
      if (url.startsWith("https://archive.org/wayback/available")) {
        return Response.json(
          url.includes("dead.example")
            ? {
                archived_snapshots: {
                  closest: {
                    available: true,
                    status: "200",
                    url: "http://web.archive.org/web/20190101000000/https://dead.example/report",
                  },
                },
              }
            : { archived_snapshots: {} },
        );
      }
      return new Response("gone", { status: 404 });
    }) as typeof fetch);
    const id = await issue(
      "R003",
      "https://dead.example/report",
      ["https://dead.example/report", "https://gone.example/x"],
      "2 links to other websites are dead",
      "Gatekeeper",
    );
    const fix = await runFix(id);
    expect(fix.status, JSON.stringify(fix.judge_report?.summaryPlain)).toBe("awaiting_approval");
    expect(fix.agent).toBe("Gatekeeper");
    expect(fix.payload.files).toEqual(["resources.html"]);
    const html = await preview(fix, "/resources");
    expect(html).toContain(
      '<a href="https://web.archive.org/web/20190101000000/https://dead.example/report">the 2019 light report</a>',
    );
    expect(html).toContain("and this guide.");
    expect(checked).toEqual(
      expect.arrayContaining(["https://dead.example/report", "https://gone.example/x"]),
    );
  }, 180_000);

  it("Scribe starts a title experiment on a low click page, and is blocked without an AI key (C16)", async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    await admin()
      .from("gsc_daily")
      .insert([
        { site_id: A.siteId, date: day(3), page: `${origin}/services`, clicks: 2, impressions: 400 },
        { site_id: A.siteId, date: day(3), page: `${origin}/about`, clicks: 30, impressions: 300 },
        { site_id: A.siteId, date: day(4), page: `${origin}/`, clicks: 50, impressions: 500 },
        { site_id: A.siteId, date: day(5), page: `${origin}/contact`, clicks: 1, impressions: 100 },
      ]);
    delete process.env.TITLE_EXPERIMENT_ALLOW_MOCK;
    await job("experiment", {}, "watch");
    const { data: card } = await admin()
      .from("agent_status")
      .select("state, current_task_plain")
      .eq("site_id", A.siteId)
      .eq("agent", "Scribe")
      .single();
    expect(card).toEqual({
      state: "blocked",
      current_task_plain: "Scribe needs an AI key to write title experiments",
    });
    expect((await admin().from("experiments").select("id").eq("site_id", A.siteId)).data).toEqual([]);

    process.env.TITLE_EXPERIMENT_ALLOW_MOCK = "1";
    try {
      await job("experiment", {}, "watch");
    } finally {
      delete process.env.TITLE_EXPERIMENT_ALLOW_MOCK;
    }
    const { data: exp } = await admin().from("experiments").select("*").eq("site_id", A.siteId).single();
    expect(exp).toMatchObject({ kind: "title", ended_at: null, result: null });
    expect(exp!.variant).toMatchObject({
      old: "services",
      new: "services | Studio Nord",
      page: `${origin}/services`,
    });
    const { data: fix } = await admin().from("fixes").select("*").eq("id", exp!.variant.fix_id).single();
    expect(fix).toMatchObject({ agent: "Scribe", status: "awaiting_approval", tier: "amber" }); // Green runs as Amber in the strict trust month
    expect(fix!.payload.files).toEqual(["services.html"]);
    expect(await preview(fix!, "/services")).toContain("<title>services | Studio Nord</title>");
  }, 180_000);
});
