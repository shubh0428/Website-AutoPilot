import { describe, expect, it } from "vitest";
import { BOTS } from "@autopilot/core";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R004 } from "./R004-robots-bots";

const O = "https://studionord.example";
const pages = () => ["/", "/projects"].map((p) => makePage({ url: `${O}${p}`, raw: healthyHtml() }));
const withRobots = (body: string, status = 200) =>
  makeContext(makeCrawl(`${O}/`, pages(), { robotsTxt: { url: `${O}/robots.txt`, status, body } }));

describe("R004 robots.txt bots", () => {
  it("flags a bot blocked from the whole site", async () => {
    const others = BOTS.filter((b) => b.token !== "GPTBot").map((b) => `User-agent: ${b.token}\nAllow: /\n`);
    const r = await R004.test(withRobots(`${others.join("\n")}\nUser-agent: GPTBot\nDisallow: /\n`));
    expect(r.passed).toBe(false);
    const gpt = r.findings.find((f) => f.titlePlain.includes("GPTBot"));
    expect(gpt?.titlePlain).toMatch(/whole site/);
  });

  it("flags public pages blocked for every bot", async () => {
    const r = await R004.test(withRobots("User-agent: *\nDisallow: /projects\n"));
    const google = r.findings.find((f) => f.titlePlain.includes("(Googlebot)"));
    expect(google?.severity).toBe("high");
    expect(google?.evidence.urls).toContain(`${O}/projects`);
  });

  it("gives RichKey only the low 'not named' finding", async () => {
    const r = await R004.test(makeContext(richkeyCrawl()));
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.severity).toBe("low");
  });

  it("passes when every bot is named and allowed", async () => {
    const r = await R004.test(withRobots(BOTS.map((b) => `User-agent: ${b.token}\nAllow: /\n`).join("\n")));
    expect(r).toMatchObject({ tested: true, passed: true });
  });

  it("is untested when robots.txt was not fetched or failed", async () => {
    expect(await R004.test(makeContext(makeCrawl(`${O}/`, pages())))).toMatchObject({ tested: false });
    expect(await R004.test(withRobots("", 503))).toMatchObject({ tested: false });
  });
});
