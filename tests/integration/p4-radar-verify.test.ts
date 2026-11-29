// Search Console and GA4 cards: "I added it" saves the card as Connecting, and Radar's check must then turn it
// Connected or say in plain English what is missing. Google is faked at the HTTP layer; the database is real.
import { generateKeyPairSync } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { setSearchFetch } from "../../apps/worker/src/ship/search";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

let A: TestTenant;
let ga4Allowed = false;

beforeAll(async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: "radar@test.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  });
  setSearchFetch((async (u: string | URL | Request) => {
    const url = String(u);
    if (url.includes("oauth2.googleapis.com/token"))
      return Response.json({ access_token: "t", expires_in: 3600 });
    if (url.includes("analyticsdata.googleapis.com") && !ga4Allowed)
      return Response.json(
        {
          error: {
            code: 403,
            status: "PERMISSION_DENIED",
            message: "User does not have sufficient permissions for this property.",
          },
        },
        { status: 403 },
      );
    return Response.json({ rows: [] });
  }) as typeof fetch);
  A = await makeTenant("radar-verify");
}, 60_000);

const card = async (type: string) =>
  (await admin().from("connections").select("status, meta").eq("site_id", A.siteId).eq("type", type).single())
    .data!;

async function runRadar() {
  await admin().rpc("request_job", {
    _site: A.siteId,
    _job_type: "radar",
    _input: { reason: "verify_connection" },
  });
  await drainFor(A.siteId, ["watch"]);
}

describe("Google cards after I added it", () => {
  it("turns Connected when Google answers, and names the missing access when it does not", async () => {
    await admin()
      .from("connections")
      .upsert(
        [
          {
            site_id: A.siteId,
            type: "gsc",
            status: "connecting",
            meta: { property: "sc-domain:example.com" },
          },
          { site_id: A.siteId, type: "ga4", status: "connecting", meta: { property_id: "554915390" } },
        ],
        { onConflict: "site_id,type" },
      );
    await runRadar();

    expect((await card("gsc")).status).toBe("connected");
    const ga4 = await card("ga4");
    expect(ga4.status).toBe("needs_attention");
    expect(ga4.meta.check_error).toContain("radar@test.iam.gserviceaccount.com");
    expect(ga4.meta.check_error).toContain("Viewer");
  }, 120_000);

  it("clears the message and connects after the client adds access and presses I added it again", async () => {
    ga4Allowed = true;
    await admin()
      .from("connections")
      .update({ status: "connecting" })
      .eq("site_id", A.siteId)
      .eq("type", "ga4");
    await runRadar();

    const ga4 = await card("ga4");
    expect(ga4.status).toBe("connected");
    expect(ga4.meta.check_error).toBeUndefined();
    expect(ga4.meta.property_id).toBe("554915390");
  }, 120_000);
});
