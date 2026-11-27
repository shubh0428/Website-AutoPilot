// Plain English helpers. House rule: no em dashes or en dashes in anything we produce.
const EM = "\u2014";
const EN = "\u2013";

/** Replace em and en dashes in generated text: ranges become "to", the rest become commas. */
export function stripDashes(text: string): string {
  return text
    .replace(new RegExp(`(\\d)\\s*[${EN}${EM}]\\s*(\\d)`, "g"), "$1 to $2")
    .replace(new RegExp(`\\s*[${EN}${EM}]\\s*`, "g"), ", ")
    .replace(/,\s*,/g, ",");
}

export function hasDashes(text: string): boolean {
  return text.includes(EM) || text.includes(EN);
}

/** Agent card messages are short: max 120 chars, cut at a word boundary with an ellipsis. */
export function cardMessage(text: string, max = 120): string {
  const clean = stripDashes(text).replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,.;:]$/, "")}\u2026`;
}

export function countWords(text: string): number {
  const m = text.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu);
  return m ? m.length : 0;
}
