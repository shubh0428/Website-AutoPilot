import { describe, expect, it } from "vitest";
import type { AgentEventKind, AgentName } from "@autopilot/core";
import type { AgentReporter, EmitOptions } from "./emitter";
import {
  changeCode,
  codeSnippet,
  redact,
  sampleChoice,
  shortDetail,
  toolMessage,
  ToolLog,
  withToolLog,
  currentToolLog,
} from "./tool-log";

interface Written {
  agent: AgentName;
  kind: AgentEventKind;
  message: string;
  payload: Record<string, unknown>;
}

function recorder(): { events: Written[]; reporter: AgentReporter } {
  const events: Written[] = [];
  const reporter: AgentReporter = {
    emit: async (agent, kind, message, opts: EmitOptions = {}) => {
      events.push({ agent, kind, message, payload: opts.payload ?? {} });
    },
    status: async () => undefined,
    handoff: async () => undefined,
  };
  return { events, reporter };
}

describe("sampleChoice", () => {
  it("shows the first five calls of a kind", () => {
    expect([1, 2, 3, 4, 5].map((n) => sampleChoice(n))).toEqual(["show", "show", "show", "show", "show"]);
  });

  it("then shows every tenth call and holds the rest back", () => {
    expect(sampleChoice(6)).toBe("hold");
    expect(sampleChoice(9)).toBe("hold");
    expect(sampleChoice(10)).toBe("show");
    expect(sampleChoice(19)).toBe("hold");
    expect(sampleChoice(20)).toBe("show");
  });
});

describe("toolMessage", () => {
  it("uses the plain English sentence when the call works", () => {
    expect(toolMessage({ message: "Read the page", action: "read page" }, true)).toBe("Read the page");
  });

  it("uses the failure sentence when there is one", () => {
    expect(
      toolMessage({ message: "Merged it", failMessage: "Could not merge it", action: "merge" }, false),
    ).toBe("Could not merge it");
  });

  it("builds a failure sentence from the action and the target", () => {
    expect(
      toolMessage(
        { message: "Opened a pull request", action: "open pull request", target: "me/site" },
        false,
      ),
    ).toBe("Could not open pull request (me/site)");
  });
});

describe("shortDetail", () => {
  it("keeps one short line and drops the stack trace", () => {
    expect(shortDetail("npm install exited with 1\n    at Object.run (/app/x.js:1:1)")).toBe(
      "npm install exited with 1",
    );
  });

  it("cuts a very long line off", () => {
    const detail = shortDetail("x".repeat(400))!;
    expect(detail).toHaveLength(200);
    expect(detail.endsWith("...")).toBe(true);
  });

  it("is empty for nothing", () => {
    expect(shortDetail(undefined)).toBeUndefined();
    expect(shortDetail("   ")).toBeUndefined();
  });
});

describe("redact", () => {
  it("removes tokens, keys and connection strings", () => {
    expect(redact("auth failed with token=abc123secret")).toBe("auth failed with token=[removed]");
    expect(redact("sent Bearer abcdefghijklmnop")).toBe("sent Bearer [removed]");
    expect(redact("cannot reach postgres://user:hunter2@db.host/app")).toContain("postgres://[removed]@");
    expect(redact("ghp_abcdefghijklmnopqrstuvwxyz")).toBe("[removed]");
  });
});

describe("codeSnippet", () => {
  it("keeps at most 40 lines and marks the cut", () => {
    const code = codeSnippet("src/app.ts", Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n"));
    expect(code.language).toBe("typescript");
    expect(code.snippet.split("\n")).toHaveLength(41);
    expect(code.snippet).toContain("... 10 more lines are not shown");
  });

  it("picks the first written file of a change", () => {
    const code = changeCode([
      { path: "public/robots.txt", content: null },
      { path: "index.html", content: "<h1>Hello</h1>" },
    ]);
    expect(code).toEqual({ path: "index.html", language: "html", snippet: "<h1>Hello</h1>" });
  });

  it("says so when the change only deletes a file", () => {
    expect(changeCode([{ path: "old.html", content: null }])).toEqual({
      path: "old.html",
      snippet: "This file is removed.",
    });
  });
});

describe("ToolLog", () => {
  it("writes one event per call with the connector, the action and how long it took", async () => {
    const { events, reporter } = recorder();
    const tools = new ToolLog(reporter, "Courier");
    const out = await tools.run(
      {
        connector: "github",
        action: "open pull request",
        target: "me/site",
        message: "Opened a pull request on GitHub with the change",
      },
      async () => "ok",
      () => ({ target: "me/site#12" }),
    );
    expect(out).toBe("ok");
    expect(events).toHaveLength(1);
    expect(events[0]!.agent).toBe("Courier");
    expect(events[0]!.kind).toBe("tool_call");
    expect(events[0]!.message).toBe("Opened a pull request on GitHub with the change");
    expect(events[0]!.payload).toMatchObject({
      connector: "github",
      action: "open pull request",
      target: "me/site#12",
      ok: true,
    });
    expect(typeof events[0]!.payload.ms).toBe("number");
  });

  it("writes a failed event with the short reason and re-raises the error", async () => {
    const { events, reporter } = recorder();
    const tools = new ToolLog(reporter, "Courier");
    await expect(
      tools.run(
        {
          connector: "github",
          action: "commit files",
          message: "Saved the change to GitHub",
          failMessage: "Could not save the change to GitHub",
        },
        () => Promise.reject(new Error("npm install exited with 1\n    at run (/app/x.js:1:1)")),
      ),
    ).rejects.toThrow("npm install exited with 1");
    expect(events[0]!.message).toBe("Could not save the change to GitHub");
    expect(events[0]!.payload).toMatchObject({ ok: false, detail: "npm install exited with 1" });
  });

  it("samples repeated calls: the first five, every tenth, then the last one", async () => {
    const { events, reporter } = recorder();
    const tools = new ToolLog(reporter, "Scout");
    for (let i = 1; i <= 23; i++) {
      await tools.run(
        { connector: "site", action: "read page", message: `Read page ${i}`, sample: "site:page" },
        async () => i,
      );
    }
    expect(events.map((e) => e.message)).toEqual([
      "Read page 1",
      "Read page 2",
      "Read page 3",
      "Read page 4",
      "Read page 5",
      "Read page 10",
      "Read page 20",
    ]);
    await tools.flush();
    expect(events.at(-1)!.message).toBe("Read page 23");
    expect(events).toHaveLength(8);
  });

  it("always writes a failed call, even in the middle of a sampled run", async () => {
    const { events, reporter } = recorder();
    const tools = new ToolLog(reporter, "Scout");
    for (let i = 1; i <= 8; i++) {
      const step = {
        connector: "site" as const,
        action: "read page",
        message: `Read page ${i}`,
        failMessage: `Could not read page ${i}`,
        sample: "site:page",
      };
      if (i === 7) {
        await expect(tools.run(step, () => Promise.reject(new Error("timed out")))).rejects.toThrow();
      } else {
        await tools.run(step, async () => i);
      }
    }
    expect(events.map((e) => e.message)).toContain("Could not read page 7");
    expect(events.filter((e) => e.payload.ok === false)).toHaveLength(1);
  });

  it("stops at the cap and says how many steps were left out", async () => {
    const { events, reporter } = recorder();
    const tools = new ToolLog(reporter, "Scout", 3);
    for (let i = 1; i <= 6; i++) {
      await tools.note({ connector: "site", action: "read page", message: `Read page ${i}` });
    }
    await tools.flush();
    expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(3);
    const summary = events.find((e) => e.kind === "thought_summary");
    expect(summary!.message).toBe(
      "This run had more steps than the console shows: 3 came after the first 3.",
    );
  });

  it("never lets a broken event write break the job", async () => {
    const reporter: AgentReporter = {
      emit: () => Promise.reject(new Error("database is away")),
      status: async () => undefined,
      handoff: async () => undefined,
    };
    const tools = new ToolLog(reporter, "Courier");
    await expect(
      tools.run({ connector: "github", action: "merge", message: "Merged it" }, async () => "done"),
    ).resolves.toBe("done");
  });

  it("gives every call inside a job the same log", async () => {
    const { events, reporter } = recorder();
    const tools = new ToolLog(reporter, "Courier");
    expect(currentToolLog()).toBeNull();
    await withToolLog(tools, async () => {
      await currentToolLog()!.run(
        { connector: "vercel", action: "roll back", message: "Pointed the site back", sample: "v" },
        async () => undefined,
      );
    });
    expect(currentToolLog()).toBeNull();
    expect(events).toHaveLength(1);
  });
});
