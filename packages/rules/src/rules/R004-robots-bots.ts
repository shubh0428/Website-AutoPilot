// R004: AI or search bots blocked, or not named, in robots.txt (bot list from spec section 13).
// Whole site blocks and blocks on crawled public paths are findings; AI bots that are not named
// at all get one low severity finding. A robots file that answers 5xx leaves the rule untested.
import type { BotInfo, RuleFinding, Severity } from "@autopilot/core";
import { BOTS } from "@autopilot/core";
import { isPrivatePath } from "../patterns";
import { isAllowed, isNamed, parseRobots } from "../robots";
import { defineRule, outcome, untested } from "./define";

const LABEL: Record<BotInfo["purpose"], string> = {
  search: "search crawler",
  ai_search: "AI search crawler",
  ai_user: "AI assistant",
  ai_training: "AI training crawler",
};

// [whole site blocked, some public paths blocked]
const SEVERITY: Record<BotInfo["purpose"], [Severity, Severity]> = {
  search: ["critical", "high"],
  ai_search: ["high", "medium"],
  ai_user: ["high", "medium"],
  ai_training: ["medium", "low"],
};

export const R004 = defineRule("R004", (ctx) => {
  const file = ctx.crawl.robotsTxt;
  if (!file || file.status >= 500) return untested();
  const hasFile = file.status < 400;
  const robots = parseRobots(hasFile ? file.body : "");
  const publicPaths = [
    ...new Set(
      ctx.crawl.pages
        .filter((p) => p.status >= 200 && p.status < 300 && !isPrivatePath(p.path))
        .map((p) => p.path || "/"),
    ),
  ];
  const excerpt = file.body.slice(0, 400);

  const findings: RuleFinding[] = [];
  const blockedKeys = new Set<string>();
  for (const bot of BOTS) {
    const name = `${bot.owner}'s ${LABEL[bot.purpose]} (${bot.token})`;
    const [siteSeverity, pathSeverity] = SEVERITY[bot.purpose];
    if (!isAllowed(robots, bot.token, "/")) {
      blockedKeys.add(bot.key);
      findings.push({
        severity: siteSeverity,
        titlePlain: `${name} is blocked from your whole site, so it cannot read or show your pages.`,
        evidence: { urls: [file.url], snippets: [{ label: "robots.txt", text: excerpt }], verified: true },
      });
      continue;
    }
    const blocked = publicPaths.filter((path) => !isAllowed(robots, bot.token, path));
    if (blocked.length === 0) continue;
    blockedKeys.add(bot.key);
    findings.push({
      severity: pathSeverity,
      titlePlain: `${name} is blocked from ${blocked.length} of your public pages, so it cannot read or show them.`,
      evidence: {
        urls: [file.url, ...blocked.map((p) => new URL(p, ctx.crawl.origin).toString())],
        snippets: [{ label: "robots.txt", text: excerpt }],
        numbers: { blockedPages: blocked.length },
        verified: true,
      },
    });
  }

  const unnamed = BOTS.filter(
    (b) => b.purpose !== "search" && !blockedKeys.has(b.key) && !isNamed(robots, b.token),
  );
  if (unnamed.length > 0) {
    findings.push({
      severity: "low",
      titlePlain: hasFile
        ? `Your robots file does not mention ${unnamed.length} AI crawlers by name, so they get no clear invitation to read your site.`
        : "Your site has no robots file, so AI crawlers get no clear invitation to read your site.",
      evidence: {
        urls: [file.url],
        snippets: [{ label: "Not named", text: unnamed.map((b) => b.token).join(", ") }],
        numbers: { unnamedBots: unnamed.length },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
