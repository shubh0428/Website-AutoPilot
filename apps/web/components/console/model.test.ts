import { describe, expect, it } from "vitest";
import type { AgentEventRow } from "../../lib/rows";
import {
  connectorLabel,
  matchesFilter,
  mergeEvents,
  parseCode,
  parseFiles,
  parseToolCall,
  rowsToText,
  toConsoleRow,
  isClientVisible,
} from "./model";

const AT = "2026-11-30T10:00:00+00:00";

function event(over: Partial<AgentEventRow> = {}): AgentEventRow {
  return {
    id: over.id ?? "e1",
    created_at: over.created_at ?? AT,
    site_id: "s1",
    run_id: null,
    agent: over.agent ?? "Scribe",
    kind: over.kind ?? "tool_call",
    message_plain: over.message_plain ?? "Scribe is writing a new title for the home page",
    payload: over.payload ?? {},
  };
}

describe("connectorLabel", () => {
  it("names the services an owner recognises", () => {
    expect(connectorLabel("gsc")).toBe("Search Console");
    expect(connectorLabel("github")).toBe("GitHub");
    expect(connectorLabel("site")).toBe("Your website");
    expect(connectorLabel(" GSC ")).toBe("Search Console");
  });

  it("still reads a connector the web app does not know yet", () => {
    expect(connectorLabel("shopify")).toBe("Shopify");
  });

  it("drops anything that is not a usable name", () => {
    expect(connectorLabel(null)).toBeNull();
    expect(connectorLabel(42)).toBeNull();
    expect(connectorLabel("")).toBeNull();
    expect(connectorLabel("<script>alert(1)</script>")).toBeNull();
  });
});

describe("parseToolCall", () => {
  it("reads the agreed payload", () => {
    const call = parseToolCall({
      connector: "github",
      action: "open pull request",
      target: "hs-Shubh/site#12",
      ok: true,
      ms: 812.4,
      detail: "Branch autopilot/title-fix",
    });
    expect(call).toEqual({
      connector: "GitHub",
      action: "open pull request",
      target: "hs-Shubh/site#12",
      ok: true,
      ms: 812,
      detail: "Branch autopilot/title-fix",
    });
  });

  it("treats a missing ok as a step that worked, and false as a failure", () => {
    expect(parseToolCall({ connector: "site" })?.ok).toBe(true);
    expect(parseToolCall({ connector: "gsc", ok: false })?.ok).toBe(false);
  });

  it("ignores junk types and empty payloads", () => {
    expect(parseToolCall(null)).toBeNull();
    expect(parseToolCall([1, 2, 3])).toBeNull();
    expect(parseToolCall({})).toBeNull();
    expect(parseToolCall({ connector: 7, action: {}, ms: "fast", ok: 0 })).toBeNull();
    const failed = parseToolCall({ connector: 7, action: {}, ms: "fast", ok: false });
    expect(failed).toEqual({
      connector: null,
      action: undefined,
      target: undefined,
      ok: false,
      ms: undefined,
      detail: undefined,
    });
  });
});

describe("parseCode", () => {
  it("keeps the path, language and snippet", () => {
    expect(parseCode({ path: "app/page.tsx", language: "TSX", snippet: "const a = 1;\n" })).toEqual({
      path: "app/page.tsx",
      language: "tsx",
      snippet: "const a = 1;",
      extraLines: 0,
    });
  });

  it("cuts a snippet at 40 lines and counts the rest", () => {
    const code = parseCode({
      path: "a.ts",
      snippet: Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n"),
    });
    expect(code?.snippet.split("\n")).toHaveLength(40);
    expect(code?.extraLines).toBe(10);
  });

  it("refuses an empty or malformed block", () => {
    expect(parseCode({ path: "a.ts", snippet: "   " })).toBeNull();
    expect(parseCode("const a = 1")).toBeNull();
    expect(parseCode({ snippet: "x" })?.path).toBe("Unnamed file");
  });
});

describe("parseFiles", () => {
  it("keeps strings only and caps the list", () => {
    expect(parseFiles(["a.ts", 3, "", "b.ts"])).toEqual(["a.ts", "b.ts"]);
    expect(parseFiles("a.ts")).toEqual([]);
    expect(parseFiles(Array.from({ length: 40 }, (_, i) => `f${i}.ts`))).toHaveLength(20);
  });
});

describe("toConsoleRow", () => {
  it("maps a tool call to a quiet row with its connector", () => {
    const row = toConsoleRow(
      event({ payload: { connector: "gsc", action: "read the clicks", ok: true, ms: 120 } }),
    );
    expect(row.tone).toBe("quiet");
    expect(row.connector).toBe("Search Console");
    expect(row.ms).toBe(120);
    expect(row.ok).toBe(true);
  });

  it("marks a failed tool call as an error even when the kind is tool_call", () => {
    const row = toConsoleRow(event({ payload: { connector: "gsc", ok: false, detail: "No access yet" } }));
    expect(row.tone).toBe("error");
    expect(row.detail).toBe("No access yet");
  });

  it("highlights a proposed change and carries its code and files", () => {
    const row = toConsoleRow(
      event({
        kind: "change_proposed",
        payload: { files: ["app/page.tsx"], code: { path: "app/page.tsx", snippet: "<title>New</title>" } },
      }),
    );
    expect(row.tone).toBe("highlight");
    expect(row.files).toEqual(["app/page.tsx"]);
    expect(row.code?.snippet).toBe("<title>New</title>");
  });

  it("writes a plain sentence when the worker sent no words", () => {
    const row = toConsoleRow(
      event({
        agent: "Radar",
        message_plain: "",
        payload: { connector: "gsc", action: "read", ok: false },
      }),
    );
    expect(row.message).toBe("Radar could not read Search Console yet.");
  });

  it("falls back to the service name when no connector is given", () => {
    const row = toConsoleRow(event({ agent: "Scout", message_plain: "", payload: { action: "read page" } }));
    expect(row.message).toBe("Scout used your website to read page.");
  });

  it("never trusts a payload that is not an object", () => {
    const row = toConsoleRow(event({ payload: "oops" as unknown as Record<string, unknown> }));
    expect(row.connector).toBeNull();
    expect(row.code).toBeNull();
    expect(row.files).toEqual([]);
  });
});

describe("matchesFilter", () => {
  const working = toConsoleRow(event({ id: "a", kind: "tool_call", payload: { connector: "site" } }));
  const finding = toConsoleRow(event({ id: "b", kind: "finding" }));
  const change = toConsoleRow(event({ id: "c", kind: "change_proposed" }));
  const failed = toConsoleRow(event({ id: "d", kind: "error" }));
  const failedCall = toConsoleRow(event({ id: "e", kind: "tool_call", payload: { ok: false } }));

  it("puts every row under All", () => {
    for (const row of [working, finding, change, failed]) expect(matchesFilter(row, "all")).toBe(true);
  });

  it("splits the rows by what the owner is looking for", () => {
    expect(matchesFilter(working, "working")).toBe(true);
    expect(matchesFilter(finding, "problems")).toBe(true);
    expect(matchesFilter(change, "changes")).toBe(true);
    expect(matchesFilter(failed, "errors")).toBe(true);
    expect(matchesFilter(failedCall, "errors")).toBe(true);
    expect(matchesFilter(failedCall, "working")).toBe(false);
    expect(matchesFilter(finding, "changes")).toBe(false);
  });
});

describe("mergeEvents", () => {
  it("keeps the newest first, drops repeats and respects the cap", () => {
    const a = event({ id: "a", created_at: "2026-11-30T10:00:00+00:00" });
    const b = event({ id: "b", created_at: "2026-11-30 10:00:05+00" });
    const c = event({ id: "c", created_at: "2026-11-30T10:00:10+00:00" });
    const merged = mergeEvents([a], [b, c, b], 10);
    expect(merged.map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(mergeEvents(merged, [], 10)).toBe(merged);
    expect(
      mergeEvents(merged, [event({ id: "d", created_at: "2026-11-30T10:00:20+00:00" })], 2),
    ).toHaveLength(2);
  });
});

describe("rowsToText", () => {
  it("writes the visible log as plain text for support", () => {
    const rows = [
      toConsoleRow(
        event({
          id: "a",
          message_plain: "Radar read the clicks from last week",
          payload: { connector: "gsc", target: "sc-domain:example.com", ok: true },
        }),
      ),
      toConsoleRow(
        event({
          id: "b",
          kind: "change_proposed",
          message_plain: "Scribe wrote a new title",
          payload: { code: { path: "app/page.tsx", snippet: "<title>New</title>" } },
        }),
      ),
    ];
    expect(rowsToText(rows, () => "10:00:00")).toBe(
      [
        "10:00:00  Scribe  [Search Console]  Radar read the clicks from last week",
        "    sc-domain:example.com",
        "10:00:00  Scribe  Scribe wrote a new title",
        "    app/page.tsx",
        "    <title>New</title>",
      ].join("\n"),
    );
  });
});

describe("Work on Autopilot Core itself stays out of the console", () => {
  const ev = (id: string, payload: Record<string, unknown>) =>
    ({
      id,
      created_at: "2026-12-06T10:00:00Z",
      site_id: "s1",
      run_id: null,
      agent: "Courier",
      kind: "published",
      message_plain: "x",
      payload,
    }) as never;

  it("hides a row marked as our own maintenance", () => {
    expect(isClientVisible(ev("a", { internal: true }))).toBe(false);
    expect(isClientVisible(ev("b", { audience: "staff" }))).toBe(false);
  });

  it("shows ordinary work on the client's site", () => {
    expect(isClientVisible(ev("c", {}))).toBe(true);
    expect(isClientVisible(ev("d", { fix_id: "f1" }))).toBe(true);
  });

  it("keeps internal rows out when events are merged in", () => {
    const merged = mergeEvents([], [ev("e", { internal: true }), ev("f", {})], 10);
    expect(merged.map((m) => m.id)).toEqual(["f"]);
  });
});
