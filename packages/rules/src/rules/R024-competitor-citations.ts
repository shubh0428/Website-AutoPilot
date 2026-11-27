// R024: for non brand prompts AI cites other sites while the client's own site is never cited.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

export const R024 = defineRule("R024", (ctx) => {
  const answers = (ctx.oracle?.answers ?? []).filter((a) => !a.isBrand);
  if (answers.length === 0) return untested();
  const domain = ctx.site.domain.replace(/^www\./, "").toLowerCase();
  const isClient = (host: string) => host === domain || host.endsWith(`.${domain}`);

  const byPrompt = new Map<
    string,
    { hosts: Set<string>; urls: Set<string>; assistants: Set<string>; clientCited: boolean }
  >();
  for (const a of answers) {
    const entry = byPrompt.get(a.prompt) ?? {
      hosts: new Set(),
      urls: new Set(),
      assistants: new Set(),
      clientCited: false,
    };
    for (const url of a.citedUrls) {
      const host = hostOf(url);
      if (!host) continue;
      if (isClient(host)) {
        entry.clientCited = true;
        continue;
      }
      entry.hosts.add(host);
      entry.urls.add(url);
      entry.assistants.add(a.assistant);
    }
    byPrompt.set(a.prompt, entry);
  }

  const findings: RuleFinding[] = [];
  for (const [prompt, e] of byPrompt) {
    if (e.clientCited || e.hosts.size === 0) continue;
    const hosts = [...e.hosts];
    findings.push({
      severity: "medium",
      titlePlain: `AI cites ${hosts.slice(0, 3).join(", ")}${hosts.length > 3 ? ` and ${hosts.length - 3} more` : ""} instead of your site for "${prompt}"`,
      evidence: {
        urls: [...e.urls].slice(0, 10),
        snippets: [
          { label: "Question", text: prompt },
          { label: "Sites cited instead of yours", text: hosts.join(", ") },
          { label: "Assistants", text: [...e.assistants].join(", ") },
        ],
        numbers: { competitorDomains: hosts.length },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
