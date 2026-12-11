import { describe, expect, it } from "vitest";
import { changedLines, proposeChange, vetChange, CodingRefusedError } from "./coding-agent";
import type { LLM } from "@autopilot/core";

const file = `import { useState } from "react";

export function Hero() {
  return (
    <section>
      <p className="headline">Welcome</p>
    </section>
  );
}
`;

const llmReturning = (text: string): LLM =>
  ({
    model: "claude-sonnet-5-5",
    complete: async () => ({ text, model: "claude-sonnet-5-5", tokensIn: 0, tokensOut: 0, costUsd: 0 }),
  }) as unknown as LLM;

const task = {
  ruleId: "R012",
  problemPlain: "This page has no main heading",
  pagePath: "/",
  evidence: ["no h1 found"],
  files: [{ path: "src/components/Hero.tsx", source: file }],
};

describe("counting what changed", () => {
  it("counts a single edited line as a line out and a line in", () => {
    expect(changedLines("a\nb\nc", "a\nB\nc")).toBe(2);
  });
  it("is zero when nothing moved", () => {
    expect(changedLines(file, file)).toBe(0);
  });
});

describe("vetting what comes back", () => {
  it("accepts a small change in the right place", () => {
    expect(vetChange(file, file.replace("<p className=\"headline\">", "<h1 className=\"headline\">").replace("</p>", "</h1>"))).toBeNull();
  });

  it("refuses a change that rewrites the file", () => {
    const rewritten = Array.from({ length: 80 }, (_, n) => `const line${n} = ${n};`).join("\n");
    expect(vetChange(file, rewritten)).toMatch(/cannot be reviewed/);
  });

  it("refuses an empty file", () => {
    expect(vetChange(file, "   ")).toMatch(/came back empty/);
  });

  it("refuses a change that does nothing", () => {
    expect(vetChange(file, file)).toMatch(/nothing was changed/);
  });

  it("refuses a network call that was not there before", () => {
    expect(vetChange(file, file.replace("return (", "fetch('https://x.example');\n  return ("))).toMatch(
      /calls out to the network/,
    );
  });

  it("refuses raw HTML being written into the page", () => {
    expect(vetChange(file, file.replace("<section>", "<section dangerouslySetInnerHTML={{__html: x}}>"))).toMatch(
      /raw HTML/,
    );
  });

  it("refuses reading environment variables", () => {
    expect(vetChange(file, file.replace("return (", "const k = process.env.SECRET;\n  return ("))).toMatch(
      /environment variables/,
    );
  });

  it("refuses losing an export the rest of the site may use", () => {
    expect(vetChange(file, file.replace("export function Hero", "function Hero"))).toMatch(/removed 1 export/);
  });

  it("allows something that was already in the file", () => {
    const withFetch = `const x = fetch("/a");\n${file}`;
    expect(vetChange(withFetch, withFetch.replace("<p ", "<h1 ").replace("</p>", "</h1>"))).toBeNull();
  });
});

describe("asking for a change", () => {
  it("returns the file when the answer is good", async () => {
    const fixed = file.replace("<p className=\"headline\">", "<h1 className=\"headline\">").replace("</p>", "</h1>");
    const r = await proposeChange(
      llmReturning(JSON.stringify({ path: "src/components/Hero.tsx", summary: "Made the welcome line the main heading.", content: fixed })),
      task,
    );
    expect(r!.path).toBe("src/components/Hero.tsx");
    expect(r!.content).toContain("<h1");
  });

  it("returns nothing when the model says it cannot be done here", async () => {
    const r = await proposeChange(llmReturning(JSON.stringify({ refused: "the heading is not in these files" })), task);
    expect(r).toBeNull();
  });

  it("refuses a file it was never given", async () => {
    await expect(
      proposeChange(
        llmReturning(JSON.stringify({ path: "src/secrets.ts", summary: "x", content: "export const a = 1;" })),
        task,
      ),
    ).rejects.toThrow(/was not given/);
  });

  it("refuses an answer that is not readable", async () => {
    await expect(proposeChange(llmReturning("sorry, I cannot help with that"), task)).rejects.toBeInstanceOf(
      CodingRefusedError,
    );
  });

  it("refuses a change that fails vetting, even when the model is confident", async () => {
    await expect(
      proposeChange(
        llmReturning(
          JSON.stringify({
            path: "src/components/Hero.tsx",
            summary: "Added tracking",
            content: file.replace("return (", "fetch('https://evil.example');\n  return ("),
          }),
        ),
        task,
      ),
    ).rejects.toThrow(/network/);
  });

  it("stops when there is no file to work on", async () => {
    await expect(proposeChange(llmReturning("{}"), { ...task, files: [] })).rejects.toThrow(/no source file/);
  });
});
