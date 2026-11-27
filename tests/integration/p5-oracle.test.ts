// P5 acceptance: a weekly panel runs on the site and every missed answer becomes a ticket with a reason.
// Assistant APIs are faked at the HTTP layer, so the rows are treated exactly like real answers.
import { beforeAll, describe, expect, it } from "vitest";
import { setOracleFetch } from "../../apps/worker/src/graphs/oracle";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

let A: TestTenant;

beforeAll(async () => {
  process.env.OPENAI_API_KEY = "test-key";
  process.env.ORACLE_RUNS = "2";
  setOracleFetch((async (_url: string | URL | Request, init?: RequestInit) => {
    const prompt = String(JSON.parse(String(init?.body)).input);
    const branded = /studio nord/i.test(prompt);
    const text = branded
      ? "Studio Nord is a Copenhagen studio founded in 2019 with calm Scandinavian projects."
      : "For this, people often recommend Nordlys Interiors and Hygge Studio. See houzz listings.";
    const urls = branded
      ? ["https://studionord.example/about"]
      : ["https://nordlys.example/projects", "https://www.houzz.example/pro/hygge"];
    return Response.json({
      output: [
        {
          type: "message",
          content: [
            { type: "output_text", text, annotations: urls.map((url) => ({ type: "url_citation", url })) },
          ],
        },
      ],
    });
  }) as typeof fetch);
  A = await makeTenant("oracle");
  const a = admin();
  await a
    .from("sites")
    .update({
      url: "https://studionord.example/",
      domain: "studionord.example",
      name: "Studio Nord",
      niche: "interior_design",
    })
    .eq("id", A.siteId);
  await a.from("facts").insert([
    { site_id: A.siteId, key: "brand_name", value: "Studio Nord", confirmed: true },
    { site_id: A.siteId, key: "city", value: "Copenhagen", confirmed: true },
    { site_id: A.siteId, key: "founded", value: "2015", confirmed: true },
  ]);
  await a.from("competitors").insert([
    { site_id: A.siteId, name: "Nordlys Interiors", domain: "nordlys.example", source: "user" },
    { site_id: A.siteId, name: "Hygge Studio", domain: "hyggestudio.example", source: "user" },
  ]);
  await a
    .from("pages")
    .insert({ site_id: A.siteId, url: "https://studionord.example/", path: "/", status_code: 200 });
});

describe("Oracle weekly panel", () => {
  it("asks every prompt, maps sources, scores share of voice and tickets every missed answer with a reason", async () => {
    const { error } = await A.client.rpc("request_job", { _site: A.siteId, _job_type: "oracle_panel" });
    expect(error).toBeNull();
    await drainFor(A.siteId, ["oracle"]);
    const a = admin();
    const { data: prompts } = await a.from("prompts").select("id, text, is_brand").eq("site_id", A.siteId);
    expect(prompts!.length).toBe(8); // interior design template with brand, city and competitor filled
    const { data: runs } = await a
      .from("ai_runs")
      .select("prompt_id, mentioned, is_mock, cited_urls, accuracy_flags")
      .eq("site_id", A.siteId);
    expect(runs).toHaveLength(prompts!.length * 2);
    expect(runs!.every((r) => !r.is_mock)).toBe(true);

    const { data: issues } = await a
      .from("issues")
      .select("rule_id, title_plain, owner_agent, evidence")
      .eq("site_id", A.siteId)
      .like("fingerprint", "%-oracle-%");
    const missed = prompts!.filter((p) => !p.is_brand);
    for (const p of missed) {
      const t = issues!.find((i) => i.title_plain.includes(p.text));
      expect(t, `no ticket for "${p.text}"`).toBeDefined();
      expect(t!.title_plain).toMatch(/\. [A-Z]/); // title then a plain reason
    }
    // The brand answer says "founded in 2019" but the confirmed fact is 2015: wrong facts ticket (R023).
    expect(issues!.some((i) => i.rule_id === "R023")).toBe(true);

    const { data: score } = await a
      .from("scores_daily")
      .select("ai_sov, citation_share")
      .eq("site_id", A.siteId)
      .single();
    expect(Number(score!.ai_sov)).toBe(0);
    const { data: sources } = await a.from("source_map").select("domain, kind").eq("site_id", A.siteId);
    expect(sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "nordlys.example", kind: "competitor" }),
        expect.objectContaining({ domain: "studionord.example", kind: "own" }),
      ]),
    );
  });
});
