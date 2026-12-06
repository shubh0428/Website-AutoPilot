// Ledger (spec sections 6 and 11, R019, R020, T04): pull candidate business facts out of page text with
// fixed patterns, group the values found per key and flag disagreements, and swap an old value for a new
// one in a source file. Pure functions: the worker reads snapshots and writes the facts tables.
import type { Tier } from "@autopilot/core";

export type FactValue = string | number;

export interface FactCandidate {
  key: string;
  value: FactValue;
  text: string; // the words it was read from
}

export interface FactObservation {
  key: string;
  value: FactValue;
  where: string; // page URL or "your confirmed facts"
}

export interface FactConflict {
  key: string;
  values: { value: FactValue; where_found: string[] }[];
}

export const CONFIRMED_WHERE = "your confirmed facts";

// Digits with spaces, brackets, hyphens or dots between digits; never across a line or a sentence end.
const PHONE_RE = /(?:\+|\b00)[ \t]?\d(?:[\d \t()-]|\.(?=\d)){7,}\d|\b0\d{1,2}[ \t-]?\d{3}[ \t-]?\d{4}\b/g;
const PHONE_ONE = new RegExp(PHONE_RE.source);
/** Any run of digits written like a phone number; used only to find a number we already know. */
const PHONE_LIKE = /(?<![\w+])\+?\d(?:[\d \t()-]|\.(?=\d)){6,}\d(?!\w)/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;

/** Endings a real address uses. Anything else at the end means the text ran into the next word. */
const TLDS = new Set(
  (
    "com net org edu gov mil int io co ai app dev me tv cc xyz info biz online site store tech agency " +
    "studio design email global in uk us ae de fr es it nl be ch at se no dk fi pl pt gr cz ro ie au " +
    "nz ca mx br ar cl za ng ke eg sa qa kw bh om jp cn hk sg my th id ph vn kr tw il tr ru ua"
  ).split(" "),
);

/**
 * A trustworthy address, or null. Some pages put a phone number, an email and a city next to each other
 * with nothing between them, and a plain match then swallows all three, for example a phone's last digits
 * followed by the address followed by a city. An ending that is not a real one proves the text ran on, so
 * the address is cut back to its real ending and the digits that belong to the phone are dropped. When the
 * ending cannot be recognised at all, nothing is reported rather than a wrong address.
 */
export function cleanEmail(raw: string): string | null {
  const at = raw.lastIndexOf("@");
  if (at < 1) return null;
  let local = raw.slice(0, at);
  const labels = raw.slice(at + 1).split(".");
  const end = labels[labels.length - 1]!.toLowerCase();
  if (!TLDS.has(end)) {
    const real = [...TLDS].filter((t) => end.startsWith(t)).sort((a, b) => b.length - a.length)[0];
    if (!real) return null; // nothing recognisable: better to report no address than a wrong one
    labels[labels.length - 1] = real;
    local = local.replace(/^\d{2,}(?=[A-Za-z])/, ""); // digits that belonged to the phone number
  }
  if (!local || !/^[A-Za-z0-9._%+-]+$/.test(local)) return null;
  return `${local}@${labels.join(".")}`.toLowerCase();
}
const STREET_RE =
  /(?:\b(?:street|st\.|road|rd\.|avenue|ave\.|lane|boulevard|blvd|building|tower|floor|suite|office|square|plaza|allee|platz)\b|\p{L}(?:gade|vej|strasse|straße|straat|gatan|veien)\b)/iu;
const NOUNS =
  "clients?|customers?|projects?|years?|employees?|staff|experts?|designers?|architects?|engineers?|people|team members?|homes?|properties|countries|offices?|awards?|reviews?";
const COUNT_RE = new RegExp(`(\\d[\\d,.]*)\\s*\\+\\s+(?:[\\p{L}-]+\\s+){0,2}?(${NOUNS})\\b`, "giu");
const FOUNDED_RE = /\b(?:founded|established|since|est\.)\s+(?:in\s+)?((?:19|20)\d{2})\b/gi;
const TEAM_RE = /\bteam of\s+(\d{1,4})\b/gi;

const TEAM_NOUNS = /^(?:employees?|staff|experts?|designers?|architects?|engineers?|people|team members?)$/i;

/** Fact key for a "<n>+ <noun>" claim, matching the keys llms.txt and R019 read. */
export function countKey(noun: string): string {
  const n = noun.toLowerCase();
  if (TEAM_NOUNS.test(n)) return "team_size";
  if (/^years?$/.test(n)) return "years_experience";
  if (/^(?:clients?|customers?)$/.test(n)) return "clients_count";
  if (n === "properties") return "properties_count";
  if (n === "countries") return "countries_count";
  return `${n.endsWith("s") ? n : `${n}s`}_count`;
}

const num = (s: string) => Number(s.replace(/[,.](?=\d{3}\b)/g, "").replace(/,/g, ""));

/** Candidate facts in visible page text. Never guesses: only what the words say. */
export function extractFacts(text: string): FactCandidate[] {
  const out: FactCandidate[] = [];
  for (const m of text.matchAll(PHONE_RE)) {
    const written = m[0].trim().replace(/\s+/g, " ");
    if (written.replace(/\D/g, "").length >= 8) out.push({ key: "phone", value: written, text: m[0] });
  }
  for (const m of text.matchAll(EMAIL_RE)) {
    const email = cleanEmail(m[0]);
    if (email) out.push({ key: "email", value: email, text: m[0] });
  }
  for (const line of text.split(/\n/)) {
    const l = line.trim();
    if (l.length < 8 || l.length > 120 || !/\d/.test(l) || !STREET_RE.test(l)) continue;
    if (PHONE_ONE.test(l)) continue;
    out.push({
      key: "office_address",
      value: l.replace(/^(?:address|office|visit us)\s*:\s*/i, ""),
      text: l,
    });
  }
  for (const m of text.matchAll(COUNT_RE)) {
    const value = num(m[1]!);
    if (Number.isFinite(value) && value > 0) out.push({ key: countKey(m[2]!), value, text: m[0] });
  }
  for (const m of text.matchAll(FOUNDED_RE)) out.push({ key: "founded", value: Number(m[1]), text: m[0] });
  for (const m of text.matchAll(TEAM_RE)) out.push({ key: "team_size", value: Number(m[1]), text: m[0] });
  return out;
}

/** Facts an LLM read from the page (JSON array of {key, value}); anything malformed is dropped. */
export function parseLlmFacts(text: string): FactCandidate[] {
  const json = text.match(/\[[\s\S]*\]/)?.[0];
  if (!json) return [];
  let rows: unknown;
  try {
    rows = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const out: FactCandidate[] = [];
  for (const r of rows as { key?: unknown; value?: unknown; quote?: unknown }[]) {
    if (typeof r?.key !== "string" || !/^[a-z][a-z0-9_]{1,40}$/.test(r.key)) continue;
    const v = r.value;
    if (!(
      (typeof v === "string" && v.trim() && v.length <= 200) ||
      (typeof v === "number" && Number.isFinite(v))
    ))
      continue;
    const value = typeof v === "string" ? v.trim() : v;
    // A model reading the same run on text can report the same glued address, so it is cleaned here too.
    if (/email/i.test(r.key) && typeof value === "string") {
      const email = cleanEmail(value);
      if (!email) continue;
      out.push({ key: r.key, value: email, text: email });
      continue;
    }
    out.push({
      key: r.key,
      value,
      text: typeof r.quote === "string" ? r.quote.slice(0, 200) : String(v),
    });
  }
  return out;
}

/** Comparable form of a value: phones on their last 8 digits, words without case or punctuation. */
export function normalizeFact(key: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  const s =
    typeof value === "string" ? value : typeof value === "number" ? String(value) : JSON.stringify(value);
  if (isPhoneKey(key)) return phoneKey(s);
  if (/email/i.test(key)) return s.trim().toLowerCase();
  const n = s.replace(/[+\s]/g, "");
  if (/^\d[\d,.]*$/.test(n)) return String(num(n));
  return (s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).join(" ");
}

/**
 * Values that disagree for the same key across pages and confirmed facts. Several emails or phone numbers on
 * one site are normal (sales, support), so for those keys only a disagreement with a confirmed value counts.
 */
export function findConflicts(
  observations: FactObservation[],
  confirmed: { key: string; value: unknown }[],
): FactConflict[] {
  const byKey = new Map<string, Map<string, { value: FactValue; where: Set<string> }>>();
  const add = (key: string, value: FactValue, where: string) => {
    const norm = normalizeFact(key, value);
    if (!norm) return;
    const values = byKey.get(key) ?? new Map();
    const hit = values.get(norm) ?? { value, where: new Set<string>() };
    hit.where.add(where);
    values.set(norm, hit);
    byKey.set(key, values);
  };
  for (const o of observations) add(o.key, o.value, o.where);
  const confirmedKeys = new Set<string>();
  for (const c of confirmed) {
    if (typeof c.value !== "string" && typeof c.value !== "number") continue;
    confirmedKeys.add(c.key);
    add(c.key, c.value, CONFIRMED_WHERE);
  }
  const out: FactConflict[] = [];
  for (const [key, values] of byKey) {
    if (values.size < 2) continue;
    if (/^(?:phone|email)$/.test(key) && !confirmedKeys.has(key)) continue;
    if (/^(?:phone|email)$/.test(key)) {
      // Only pages that show a value other than the confirmed one disagree.
      const others = [...values.values()].filter((v) => !v.where.has(CONFIRMED_WHERE));
      if (!others.length) continue;
    }
    out.push({
      key,
      values: [...values.values()]
        .sort((a, b) => b.where.size - a.where.size)
        .map((v) => ({ value: v.value, where_found: [...v.where].sort() })),
    });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** Most common value per key, for unconfirmed fact suggestions. */
export function bestValues(
  observations: FactObservation[],
): Map<string, { value: FactValue; where: string }> {
  const counts = new Map<string, Map<string, { value: FactValue; where: string; n: number }>>();
  for (const o of observations) {
    const norm = normalizeFact(o.key, o.value);
    if (!norm) continue;
    const m = counts.get(o.key) ?? new Map();
    const hit = m.get(norm) ?? { value: o.value, where: o.where, n: 0 };
    hit.n++;
    m.set(norm, hit);
    counts.set(o.key, m);
  }
  const out = new Map<string, { value: FactValue; where: string }>();
  for (const [key, m] of counts) {
    const top = [...m.values()].sort((a, b) => b.n - a.n)[0]!;
    out.set(key, { value: top.value, where: top.where });
  }
  return out;
}

/** Prices and legal claims are Red (spec section 7); every other fact change is Amber. */
export function factTier(key: string): Tier {
  return /price|fee|cost|rate|tariff|legal|licen[cs]e|regist|vat|tax|terms|warrant|guarantee|refund|insur|certif/i.test(
    key,
  )
    ? "red"
    : "amber";
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phoneKey = (s: string) => s.replace(/\D/g, "").slice(-8);
const isPhoneKey = (key: string) => /phone|mobile|whatsapp/i.test(key);
const isNumeric = (s: string) => /^\d[\d,.]*$/.test(s);

/** A standalone number: not part of a longer number, a decimal or a version. */
const numberRe = (n: string) => new RegExp(`(?<![\\d.,])${escapeRe(n)}(?![\\d]|[.,]\\d)`, "g");

export function factString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

/** True when the text shows the value: as written, any phone format of the same number, or a standalone number. */
export function containsValue(text: string, key: string, value: unknown): boolean {
  const s = factString(value);
  if (!s) return false;
  if (isPhoneKey(key) && phoneKey(s).length >= 7)
    return [...text.matchAll(PHONE_LIKE)].some((m) => phoneKey(m[0]) === phoneKey(s));
  if (isNumeric(s)) return numberRe(s).test(text);
  return text.includes(s);
}

/** The words a line uses to label this fact, for example project_location: "project location", "location". */
function labelsFor(key: string): string[] {
  const words = key.split("_").filter(Boolean);
  const out = new Set<string>([words.join(" ")]);
  if (words.length > 1) out.add(words[words.length - 1]!);
  return [...out].filter(Boolean);
}

/** True when this line actually states the fact, as in "- Location: Noida" or "Location = Noida". */
function statesFact(line: string, key: string): boolean {
  return labelsFor(key).some((label) =>
    new RegExp(`(^|[-*\\s>|])${escapeRe(label)}s?\\s*[:=]`, "i").test(line),
  );
}

/**
 * Words a change invented by writing one next to itself, such as "Greater Greater Noida" or "NCR and
 * NCR". A real page never says these, so a result that introduces one is thrown away rather than shown.
 */
export function introducesNonsense(before: string, after: string): boolean {
  const doubled = /\b(\p{L}[\p{L}'-]*)(\s+(?:&|and|or)\s+|\s+)\1\b/giu;
  const found = (s: string) => new Set((s.match(doubled) ?? []).map((m) => m.toLowerCase()));
  const was = found(before);
  return [...found(after)].some((m) => !was.has(m));
}

/**
 * Replace an old fact value with the new one in a source file (HTML or plain text). Phones match in any
 * format and in tel: links; numbers change only in text and script content, never in tag attributes such as
 * widths. Words are changed only on the line that states the fact, never everywhere they appear: replacing
 * every "Noida" once turned a list of areas into "Greater Greater Noida" and moved the business.
 * Returns null when nothing changed, when the file never states the fact, or when the result reads wrong.
 */
export function replaceFactValue(
  content: string,
  key: string,
  oldValue: unknown,
  newValue: unknown,
): string | null {
  const from = factString(oldValue);
  const to = factString(newValue);
  if (!from || !to || from === to) return null;
  let out: string;
  if (isPhoneKey(key) && phoneKey(from).length >= 7) {
    const old = phoneKey(from);
    const toTel = to.replace(/[^\d+]/g, "");
    out = content
      .replace(/tel:([+\d().-]+)/g, (m, num: string) => (phoneKey(num) === old ? `tel:${toTel}` : m))
      .replace(PHONE_LIKE, (m) => (phoneKey(m) === old ? to : m));
  } else if (isNumeric(from)) {
    const re = numberRe(from);
    out = content.includes("<")
      ? content.replace(/>([^<]*)</g, (_m, t: string) => `>${t.replace(re, to)}<`)
      : content.replace(re, to);
  } else {
    out = content
      .split("\n")
      .map((line) => (statesFact(line, key) && line.includes(from) ? line.split(from).join(to) : line))
      .join("\n");
  }
  if (out === content) return null;
  return introducesNonsense(content, out) ? null : out;
}
