import { describe, expect, it } from "vitest";
import { attributeLeads } from "./attribution";

describe("C07 lead attribution", () => {
  it("joins leads with sessions per page and per channel", () => {
    const out = attributeLeads(
      [
        { landing_page: "https://a.example/services/", channel: "Organic Search", source: "google" },
        { landing_page: "/services", channel: "organic_search", source: "google" },
        { landing_page: "https://a.example/", channel: "AI assistants", source: "chatgpt.com" },
        { landing_page: null, channel: null, source: null },
      ],
      [
        { page: "/services", channel: "Organic Search", sessions: 200 },
        { page: "/", channel: "ai_assistants", sessions: 50 },
        { page: "/blog", channel: "Direct", sessions: 80 },
      ],
    );
    expect(out.totalLeads).toBe(4);
    expect(out.rows).toEqual([
      { page: "/services", channel: "organic_search", leads: 2, sessions: 200, leadsPer100Sessions: 1 },
      { page: "/", channel: "ai_assistants", leads: 1, sessions: 50, leadsPer100Sessions: 2 },
      { page: "unknown", channel: "unknown", leads: 1, sessions: 0, leadsPer100Sessions: null },
    ]);
    expect(out.byChannel.map((r) => [r.channel, r.leads, r.sessions])).toEqual([
      ["organic_search", 2, 200],
      ["ai_assistants", 1, 50],
      ["unknown", 1, 0],
      ["direct", 0, 80],
    ]);
    expect(out.byPage.map((r) => r.page)).toEqual(["/services", "/", "unknown"]);
  });

  it("keeps only page, channel and counts", () => {
    const out = attributeLeads(
      [{ landing_page: "/contact?email=x@y.z", channel: "email", source: "newsletter" }],
      [],
    );
    expect(Object.keys(out.rows[0]!).sort()).toEqual([
      "channel",
      "leads",
      "leadsPer100Sessions",
      "page",
      "sessions",
    ]);
    expect(out.rows[0]!.page).toBe("/contact");
  });
});
