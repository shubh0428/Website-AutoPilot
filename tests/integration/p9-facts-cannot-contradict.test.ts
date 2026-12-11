// Two confirmed facts could contradict each other, and on a live client they did: `location` and
// `office_address` were both confirmed as "Faridabad, Haryana" while `office_location` was confirmed
// as "Noida". Every agent that reads the registry then has to pick one, and whichever it picks it is
// publishing a claim about somebody's business that half the registry disagrees with.
import { beforeAll, describe, expect, it } from "vitest";
import { admin, makeTenant, sql, type TestTenant } from "./helpers";

let A: TestTenant;

beforeAll(async () => {
  A = await makeTenant("facts");
}, 60_000);

const putFact = async (key: string, value: string, confirmed: boolean) =>
  admin().from("facts").insert({ site_id: A.siteId, key, value, confirmed });

describe("a confirmed fact that contradicts another", () => {
  // The value is kept but not as confirmed. Agents only act on confirmed facts, so nothing reaches
  // a client's site while the clash waits to be settled.
  it("does not let the contradicting value stand as confirmed", async () => {
    expect((await putFact("office_address", "Faridabad, Haryana", true)).error).toBeNull();
    expect((await putFact("office_location", "Noida", true)).error).toBeNull();
    const rows = await sql<{ confirmed: boolean }>(
      "select confirmed from public.facts where site_id = $1 and key = 'office_location'",
      [A.siteId],
    );
    expect(rows[0]!.confirmed, "a contradiction must not be confirmed").toBe(false);
  });

  it("leaves the fact that was already confirmed untouched", async () => {
    const rows = await sql<{ value: string; confirmed: boolean }>(
      "select value #>> '{}' as value, confirmed from public.facts where site_id = $1 and key = 'office_address'",
      [A.siteId],
    );
    expect(rows[0]!.value).toBe("Faridabad, Haryana");
    expect(rows[0]!.confirmed).toBe(true);
  });

  it("records the clash so somebody is asked to settle it", async () => {
    const rows = await sql<{ key: string; status: string }>(
      "select key, status from public.fact_conflicts where site_id = $1 and key = 'business_address'",
      [A.siteId],
    );
    expect(rows.length, "the clash must be visible, not only refused").toBeGreaterThan(0);
    expect(rows[0]!.status).toBe("open");
  });

  it("allows the same value said in a different way", async () => {
    expect((await putFact("location", "  faridabad, haryana  ", true)).error).toBeNull();
  });

  it("allows an unconfirmed value to disagree, which is what the conflict report is for", async () => {
    expect((await putFact("city", "Noida", false)).error).toBeNull();
  });

  // "location" and "project_location" look alike and mean different things: one is where the
  // business is, the other is where a job was. Refusing true facts would be worse than the problem.
  it("does not treat where a project was as where the business is", async () => {
    expect((await putFact("project_location", "Greater Noida", true)).error).toBeNull();
  });

  it("keeps separate subjects separate", async () => {
    expect((await putFact("founder", "Vikas Pundir", true)).error).toBeNull();
    expect((await putFact("founder_name", "Someone Else", true)).error).toBeNull();
    const rows = await sql<{ key: string; confirmed: boolean }>(
      "select key, confirmed from public.facts where site_id = $1 and key in ('founder','founder_name') order by key",
      [A.siteId],
    );
    expect(rows.map((r) => r.confirmed), "two names for one founder must not both stand").toEqual([
      true,
      false,
    ]);
  });
});
