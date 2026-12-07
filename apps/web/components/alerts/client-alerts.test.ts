import { describe, expect, it } from "vitest";
import { alertMessage, clientAlerts } from "./client-alerts";
import type { AgentEventRow } from "@/lib/rows";

const BASE = "/acme/sites/site-1";
const row = (over: Partial<AgentEventRow>): AgentEventRow =>
  ({
    id: Math.random().toString(36).slice(2),
    created_at: "2026-12-06T10:00:00Z",
    site_id: "site-1",
    run_id: null,
    agent: "Scribe",
    kind: "status",
    message_plain: "",
    payload: {},
    ...over,
  }) as AgentEventRow;

describe("What the client is interrupted for", () => {
  it("shows only the four moments that affect their own site", () => {
    const rows = [
      row({
        kind: "finding",
        message_plain: "11 of 15 images are much bigger than the size shown on screen",
      }),
      row({
        kind: "waiting_approval",
        message_plain: 'Draft saved, waiting for your approval: Publish "A post"',
      }),
      row({ kind: "published", message_plain: 'Live: Publish "A post"' }),
      row({ kind: "rolled_back", message_plain: 'Rolled back "Publish a post": the page now answers 404' }),
      row({ kind: "status", message_plain: "Choosing the next fix" }),
      row({ kind: "tool_call", message_plain: "Read the page https://example.com/" }),
      row({ kind: "thought_summary", message_plain: "Read 9 of up to 200 pages" }),
      row({ kind: "metric", message_plain: "Bot readability 99.4" }),
      row({ kind: "error", message_plain: "Google API failed with status 403" }),
    ];
    expect(clientAlerts(rows, BASE).map((a) => a.kind)).toEqual([
      "finding",
      "waiting_approval",
      "published",
      "rolled_back",
    ]);
  });

  it("never tells a client about work on Autopilot Core itself", () => {
    const ours = [
      row({ kind: "published", message_plain: "Live: fix the Judge", payload: { internal: true } }),
      row({ kind: "finding", message_plain: "A bug in our own console", payload: { audience: "staff" } }),
      row({ kind: "published", message_plain: "Platform wide change", site_id: "" as unknown as string }),
    ];
    expect(clientAlerts(ours, BASE)).toEqual([]);
  });

  it("never pops up the pretend finding from the test job button", () => {
    const demo = row({
      kind: "finding",
      message_plain: "Test finding: this is a demo, nothing on your site changed",
      payload: { demo: true },
    });
    expect(clientAlerts([demo], BASE)).toEqual([]);
  });

  it("sends each popup to the screen that answers it", () => {
    const got = clientAlerts(
      [
        row({ kind: "finding", message_plain: "A page has no main heading" }),
        row({ kind: "waiting_approval", message_plain: "Ready: Publish a post" }),
        row({ kind: "published", message_plain: "Live: Publish a post" }),
        row({ kind: "rolled_back", message_plain: "Rolled back: a page broke" }),
      ],
      BASE,
    ).map((a) => a.href);
    expect(got).toEqual([`${BASE}/issues`, `${BASE}/approvals`, `${BASE}/changes`, `${BASE}/changes`]);
  });

  it("marks only an undone change as a problem", () => {
    const tones = clientAlerts(
      [
        row({ kind: "published", message_plain: "Live: a change" }),
        row({ kind: "rolled_back", message_plain: "Rolled back: a change" }),
      ],
      BASE,
    ).map((a) => a.tone);
    expect(tones).toEqual(["default", "error"]);
  });
});

describe("How each popup reads", () => {
  it("says what happened to their site, in one plain sentence", () => {
    expect(
      alertMessage(row({ kind: "finding", message_plain: "Images are bigger than the size shown" })),
    ).toBe("Found on your site: Images are bigger than the size shown");
    expect(
      alertMessage(
        row({
          kind: "waiting_approval",
          message_plain: 'Draft saved, waiting for your approval: Publish "A post"',
        }),
      ),
    ).toBe('Ready for your approval: Publish "A post"');
    expect(alertMessage(row({ kind: "published", message_plain: 'Live: Publish "A post"' }))).toBe(
      'Now live on your site: Publish "A post"',
    );
    expect(
      alertMessage(row({ kind: "rolled_back", message_plain: "Rolled back: the page answers 404" })),
    ).toBe("Undone on your site: the page answers 404");
  });

  it("leaves names and wording exactly as written", () => {
    expect(alertMessage(row({ kind: "finding", message_plain: "CHIITRA wall art has no description" }))).toBe(
      "Found on your site: CHIITRA wall art has no description",
    );
    expect(alertMessage(row({ kind: "finding", message_plain: "Google cannot read this page" }))).toBe(
      "Found on your site: Google cannot read this page",
    );
  });

  it("drops an event with nothing to say", () => {
    expect(clientAlerts([row({ kind: "finding", message_plain: "   " })], BASE)).toEqual([]);
  });
});

describe("Where a design popup sends someone", () => {

  it("sends a design finding to the Design tab, not the Issues tab", () => {
    const [alert] = clientAlerts(
      [
        row({
          kind: "finding",
          agent: "Composer",
          message_plain: "Your home page has 3 new designs ready to look at.",
        }),
      ],
      BASE,
    );
    expect(alert?.href).toBe(`${BASE}/design`);
    // The design agents already write a full sentence, so the "Found on your site" label would fight it.
    expect(alert?.message).toBe("Your home page has 3 new designs ready to look at.");
  });

  it("still sends an SEO finding to the Issues tab", () => {
    const [alert] = clientAlerts(
      [row({ kind: "finding", agent: "Doctor", message_plain: "A page answers 404" })],
      BASE,
    );
    expect(alert?.href).toBe(`${BASE}/issues`);
    expect(alert?.message).toBe("Found on your site: A page answers 404");
  });

  it("keeps a design approval going to the approvals screen", () => {
    const [alert] = clientAlerts(
      [row({ kind: "waiting_approval", agent: "Builder", message_plain: "Publish the new home page" })],
      BASE,
    );
    expect(alert?.href).toBe(`${BASE}/approvals`);
  });

  it("never shows our own design pattern testing to a client", () => {
    expect(
      clientAlerts(
        [
          row({
            kind: "finding",
            agent: "Critic",
            message_plain: "45 design patterns approved",
            payload: { internal: true },
          }),
        ],
        BASE,
      ),
    ).toEqual([]);
  });
});
