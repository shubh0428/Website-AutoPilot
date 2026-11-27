// Shared patterns for the problem library.

/** Private paths (R006, R031). Agents NEVER open these, they only report that they are exposed. */
export const PRIVATE_PATH_RE =
  /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(admin|administrator|wp-admin|login|signin|sign-in|dashboard|account|accounts|api|internal|private|staff|cms|backend|panel|cpanel|phpmyadmin|leads|crm|checkout\/admin)(\/|$|\?)/i;

export function isPrivatePath(urlOrPath: string): boolean {
  let path = urlOrPath;
  try {
    path = new URL(urlOrPath).pathname;
  } catch {
    // already a path
  }
  return PRIVATE_PATH_RE.test(path);
}

/** Placeholder and template leftovers (R025). */
export const PLACEHOLDER_PATTERNS: { label: string; re: RegExp }[] = [
  { label: "Template token", re: /###[A-Z_]+###/ },
  { label: "Lorem ipsum", re: /lorem ipsum/i },
  { label: "Empty countdown", re: /\b00\s*min\s*00\s*sec\b/i },
  { label: "Unfilled template braces", re: /\{\{\s*[\w.]*\s*\}\}/ },
  { label: "TODO left in copy", re: /\bTODO\b/ },
  { label: "Unfilled placeholder", re: /\[(?:insert|your)[^\]]{0,30}\]/i },
];

/** Rendered text that means "not found" even when the status is 200 (R002, R003). */
export const NOT_FOUND_TEXT_RE =
  /\b(page not found|404 not found|this page (?:could not|couldn't|can't|cannot) be found|page (?:does not|doesn't) exist|nothing (?:was )?found here)\b/i;

/** Words that mark a public JSON record as unpublished (R032). */
export const DRAFT_FLAG_KEYS = [
  "draft",
  "is_draft",
  "isDraft",
  "published",
  "is_published",
  "isPublished",
  "status",
  "visibility",
];

/** Entity names that must never be read (R032 guard). */
export const SENSITIVE_ENTITY_RE =
  /\b(user|users|lead|leads|contact|contacts|customer|customers|payment|payments|order|orders|enquir(?:y|ies)|inquir(?:y|ies)|subscriber)s?\b/i;

/** Common words for language detection in R025 (language mismatch vs site language). */
export const LANGUAGE_STOPWORDS: Record<string, string[]> = {
  en: ["the", "and", "for", "with", "you", "your", "our", "are", "this", "that"],
  sv: ["och", "för", "din", "att", "det", "som", "med", "tack", "förfrågan", "vi"],
  de: ["und", "der", "die", "das", "mit", "für", "ihre", "wir", "nicht", "sie"],
  fr: ["et", "les", "des", "pour", "avec", "vous", "nous", "est", "une", "dans"],
  es: ["y", "los", "las", "para", "con", "usted", "nosotros", "una", "por", "del"],
  ar: ["في", "من", "على", "إلى", "عن", "مع", "هذا", "التي", "الذي", "أن"],
};

export function detectLanguage(text: string): string | null {
  const words = text.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  if (words.length < 4) return null;
  let best: string | null = null;
  let bestScore = 0;
  for (const [lang, stops] of Object.entries(LANGUAGE_STOPWORDS)) {
    const score = words.filter((w) => stops.includes(w)).length;
    if (score > bestScore) {
      best = lang;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : null;
}
