/** "office_address" becomes "Office address". */
export function factLabel(key: string): string {
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
}

/** "Opening hours" becomes "opening_hours". */
export function factKey(label: string): string {
  return label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

export function factText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Shows a URL without the scheme so the place it was found reads like a path. */
export function placeLabel(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "home page" : u.pathname.replace(/\/$/, "");
    return `${u.host}${path === "home page" ? " (home page)" : path}`;
  } catch {
    return url;
  }
}
