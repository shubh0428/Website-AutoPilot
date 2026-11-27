import type { CSSProperties } from "react";
import { contrastRatio, dark, light } from "@autopilot/ui";
import { z } from "zod";

// Agency white label (spec C18): brand name, logo, accent colour and custom domain, saved in
// orgs.white_label and used only while the org is on the agency plan. Pure checks, safe in the browser;
// the server helper `whiteLabelFor` lives in lib/billing.ts.

export const DEFAULT_BRAND_NAME = "Autopilot Core";

/**
 * No single colour reaches 4.5 to 1 on both our dark and light backgrounds, so the accent must reach the
 * WCAG AA level for buttons, icons and large text (3 to 1) on both.
 */
export const ACCENT_MIN_CONTRAST = 3;

export interface WhiteLabel {
  name: string;
  /** https only; null means our wordmark. */
  logoUrl: string | null;
  /** #RRGGBB; null means the design token accent. */
  accent: string | null;
  /** Text colour on the accent fill (#RRGGBB) or null with the token accent. */
  accentInk: string | null;
  domain: string | null;
}

export const WHITE_LABEL_DEFAULT: WhiteLabel = {
  name: DEFAULT_BRAND_NAME,
  logoUrl: null,
  accent: null,
  accentInk: null,
  domain: null,
};

/** Stored shape of orgs.white_label. */
export interface StoredWhiteLabel {
  name?: string;
  logoUrl?: string;
  accent?: string;
  domain?: string;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export function checkAccent(raw: string): Checked<string> {
  const m = raw.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return { ok: false, error: "Enter the colour as a hex code like #2F6FEB." };
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  const accent = `#${hex.toUpperCase()}`;
  const onDark = contrastRatio(accent, dark.bg);
  const onLight = contrastRatio(accent, light.bg);
  const [worst, where] = onDark < onLight ? [onDark, "dark"] : [onLight, "light"];
  if (worst < ACCENT_MIN_CONTRAST)
    return {
      ok: false,
      error: `That colour is too hard to see on the ${where} background (${worst.toFixed(1)} to 1). Pick one with at least ${ACCENT_MIN_CONTRAST} to 1 on both backgrounds.`,
    };
  if (contrastRatio(accent, accentInkFor(accent)) < 4.5)
    return {
      ok: false,
      error: "Button text on that colour would be hard to read. Pick a slightly lighter or darker shade.",
    };
  return { ok: true, value: accent };
}

/** Dark or white text on the accent fill, whichever reads better. */
export function accentInkFor(accent: string): string {
  return contrastRatio(accent, dark.bg) >= contrastRatio(accent, light.surface) ? dark.bg : light.surface;
}

export function checkLogoUrl(raw: string): Checked<string> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, error: "Enter the full logo address, starting with https://" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "The logo address must start with https://" };
  if (url.href.length > 500) return { ok: false, error: "That logo address is too long." };
  return { ok: true, value: url.href };
}

const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function checkDomain(raw: string): Checked<string> {
  const host = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!HOSTNAME.test(host))
    return { ok: false, error: "Enter a domain like reports.youragency.com, without https:// or a path." };
  return { ok: true, value: host };
}

export function checkBrandName(raw: string): Checked<string> {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 60)
    return { ok: false, error: "Use a brand name between 1 and 60 characters." };
  return { ok: true, value: name };
}

export type WhiteLabelField = "name" | "logoUrl" | "accent" | "domain";

/** Validates the form. Empty optional fields are dropped (back to our defaults). */
export function parseWhiteLabelInput(
  input: Record<WhiteLabelField, string>,
): { ok: true; value: StoredWhiteLabel } | { ok: false; field: WhiteLabelField; error: string } {
  const value: StoredWhiteLabel = {};
  const checks: [WhiteLabelField, (s: string) => Checked<string>][] = [
    ["name", checkBrandName],
    ["logoUrl", checkLogoUrl],
    ["accent", checkAccent],
    ["domain", checkDomain],
  ];
  for (const [field, check] of checks) {
    const raw = input[field].trim();
    if (!raw) {
      if (field === "name")
        return { ok: false, field, error: "Enter the brand name your clients should see." };
      continue;
    }
    const r = check(raw);
    if (!r.ok) return { ok: false, field, error: r.error };
    value[field] = r.value;
  }
  return { ok: true, value };
}

const Stored = z.object({
  name: z.string().optional(),
  logoUrl: z.string().optional(),
  accent: z.string().optional(),
  domain: z.string().optional(),
});

/** Brand to show for an org: its white label on the agency plan, otherwise our defaults. */
export function resolveWhiteLabel(plan: string, stored: unknown): WhiteLabel {
  if (plan !== "agency") return WHITE_LABEL_DEFAULT;
  const s = Stored.safeParse(stored ?? {});
  if (!s.success) return WHITE_LABEL_DEFAULT;
  // Re-check stored values so a hand edited row can never put an unsafe URL or colour on screen.
  const name = s.data.name ? checkBrandName(s.data.name) : null;
  const logo = s.data.logoUrl ? checkLogoUrl(s.data.logoUrl) : null;
  const accent = s.data.accent ? checkAccent(s.data.accent) : null;
  const domain = s.data.domain ? checkDomain(s.data.domain) : null;
  return {
    name: name?.ok ? name.value : DEFAULT_BRAND_NAME,
    logoUrl: logo?.ok ? logo.value : null,
    accent: accent?.ok ? accent.value : null,
    accentInk: accent?.ok ? accentInkFor(accent.value) : null,
    domain: domain?.ok ? domain.value : null,
  };
}

/**
 * CSS variables that swap the token accent for the brand accent inside a wrapper element. Our Tailwind
 * theme is `@theme inline`, so `bg-accent`, `text-accent-ink` and the focus ring follow these variables.
 */
export function whiteLabelStyle(wl: WhiteLabel): CSSProperties | undefined {
  if (!wl.accent || !wl.accentInk) return undefined;
  // CSSProperties has no index for custom properties; these two are the only keys set.
  const vars = { "--accent": wl.accent, "--accent-ink": wl.accentInk } as CSSProperties;
  return vars;
}
