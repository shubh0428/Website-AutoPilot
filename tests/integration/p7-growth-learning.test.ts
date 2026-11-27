// P7 growth slice, C13 learning store: fix outcomes (live or rolled back, with 28 day Search Console click
// deltas on the changed pages), rejections and finished experiments from two sites roll up into anonymous
// playbook rows for their niche. The playbook holds no site ids.
import { beforeAll, describe, expect, it } from "vitest";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

const niche = `growth-test-${Math.random().toString(36).slice(2, 8)}`;
let A: TestTenant;
let B: TestTenant;

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function liveFix(t: TestTenant, agent: string, status: "live" | "rolled_back", file: string) {
  const { data, error } = await admin()
    .from("fixes")
    .insert({
      site_id: t.siteId,
      agent,
      tier: "amber",
      mode: "github",
      status,
      kind: "code",
      payload: { files: [file] },
      live_at: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

async function clicks(t: TestTenant, page: string, rows: [number, number][]) {
  const { error } = await admin()
    .from("gsc_daily")
    .insert(
      rows.map(([offset, c]) => ({
        site_id: t.siteId,
        date: day(offset),
        page,
        query: "calm interiors",
        clicks: c,
        impressions: c * 10,
      })),
    );
  if (error) throw error;
}

beforeAll(async () => {
  A = await makeTenant("learning-a");
  B = await makeTenant("learning-b");
  const a = admin();
  await a.from("sites").update({ niche }).in("id", [A.siteId, B.siteId]);

  // Site A: Scribe's change doubled clicks on /about; Lantern's change was rolled back.
  await liveFix(A, "Scribe", "live", "about.html");
  await clicks(A, "https://learning-a.example/about", [
    [-50, 10],
    [-30, 20],
  ]);
  await liveFix(A, "Lantern", "rolled_back", "index.html");
  // Site B: Scribe's change lost clicks; one Marker change was rejected by the owner; a format test won.
  await liveFix(B, "Scribe", "live", "services.html");
  await clicks(B, "https://learning-b.example/services/", [
    [-45, 40],
    [-35, 20],
  ]);
  await a.from("experiments").insert([
    {
      site_id: B.siteId,
      kind: "fix_outcome",
      variant: { agent: "Marker", kind: "code" },
      result: { decision: "rejected", reason: "Not now" },
    },
    {
      site_id: B.siteId,
      kind: "format",
      variant: { format: "FAQ" },
      ended_at: new Date().toISOString(),
      result: { uplift: 0.2 },
    },
    { site_id: B.siteId, kind: "format", variant: { format: "listicle" }, result: null }, // still running
  ]);
});

describe("C13 learning store", () => {
  it("aggregates outcomes from two sites into anonymous playbook rows", async () => {
    await admin().rpc("request_job", { _site: A.siteId, _job_type: "learning", _input: { global: true } });
    await drainFor(A.siteId, ["report"]);
    const { data: rows } = await admin()
      .from("playbook")
      .select("*")
      .eq("niche", niche)
      .order("kind")
      .order("variant");
    expect(
      rows!.map((r) => [
        r.kind,
        r.variant,
        r.successes,
        r.trials,
        r.mean_uplift === null ? null : Number(r.mean_uplift),
      ]),
    ).toEqual([
      ["agent", "Lantern", 0, 1, null],
      ["agent", "Marker", 0, 1, null],
      ["agent", "Scribe", 1, 2, 0.25], // A: 10 to 20 clicks (+1.0), B: 40 to 20 (-0.5)
      ["format", "faq", 1, 1, 0.2],
    ]);
    expect(Object.keys(rows![0]!)).not.toContain("site_id");

    // Weekly reruns replace the counts instead of adding to them.
    await admin().rpc("request_job", { _site: A.siteId, _job_type: "learning", _input: { global: true } });
    await drainFor(A.siteId, ["report"]);
    const { data: again } = await admin()
      .from("playbook")
      .select("variant, trials")
      .eq("niche", niche)
      .eq("variant", "Scribe")
      .single();
    expect(again!.trials).toBe(2);
  }, 120_000);
});
