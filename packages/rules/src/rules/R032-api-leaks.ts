// R032: JSON the public page itself calls contains draft or unpublished records.
// Guard: any endpoint, collection or record that looks like user, lead, contact or payment data is skipped unread.
import type { RuleFinding } from "@autopilot/core";
import { DRAFT_FLAG_KEYS, SENSITIVE_ENTITY_RE } from "../patterns";
import { defineRule, outcome, untested } from "./define";

const TYPE_KEYS = ["type", "_type", "__typename", "entity", "kind", "model"];

type JsonRecord = Record<string, unknown>;

const isRecord = (v: unknown): v is JsonRecord => typeof v === "object" && v !== null && !Array.isArray(v);

/** Record collections in a JSON body: a top level array, or array values of a top level object. Sensitive keys are skipped. */
function collections(body: unknown): unknown[][] {
  if (Array.isArray(body)) return [body];
  if (!isRecord(body)) return [];
  return Object.entries(body)
    .filter(([key, v]) => Array.isArray(v) && !SENSITIVE_ENTITY_RE.test(key))
    .map(([, v]) => v as unknown[]);
}

function isSensitive(record: JsonRecord): boolean {
  return TYPE_KEYS.some((k) => typeof record[k] === "string" && SENSITIVE_ENTITY_RE.test(record[k]));
}

export function isDraft(record: JsonRecord): boolean {
  for (const key of DRAFT_FLAG_KEYS) {
    if (!(key in record)) continue;
    const v = record[key];
    const k = key.toLowerCase();
    if ((k === "draft" || k === "is_draft" || k === "isdraft") && v === true) return true;
    if ((k === "published" || k === "is_published" || k === "ispublished") && v === false) return true;
    if (k === "status" && typeof v === "string" && /^(draft|unpublished)$/i.test(v)) return true;
    if (k === "visibility" && typeof v === "string" && /^private$/i.test(v)) return true;
  }
  return false;
}

export const R032 = defineRule("R032", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => Array.isArray(p.rendered?.networkJson));
  if (pages.length === 0) return untested();
  const findings: RuleFinding[] = [];
  const reported = new Set<string>();
  for (const page of pages) {
    for (const call of page.rendered!.networkJson!) {
      if (SENSITIVE_ENTITY_RE.test(call.url) || reported.has(call.url)) continue;
      let total = 0;
      let drafts = 0;
      for (const list of collections(call.body)) {
        for (const item of list) {
          if (!isRecord(item) || isSensitive(item)) continue;
          total++;
          if (isDraft(item)) drafts++;
        }
      }
      if (drafts === 0) continue;
      reported.add(call.url);
      findings.push({
        pageUrl: page.url,
        severity: "high",
        titlePlain: `Your site publicly loads ${drafts} of ${total} records that are unpublished drafts`,
        evidence: {
          urls: [page.url, call.url],
          snippets: [{ label: "Public data feed the page calls", text: call.url }],
          numbers: { drafts, total },
          verified: true,
        },
      });
    }
  }
  return outcome(findings);
});
