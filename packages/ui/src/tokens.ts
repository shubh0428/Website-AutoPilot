// Design tokens. Keep in sync with DESIGN.md and apps/web/app/globals.css (tokens.test.ts checks the CSS).
export const dark = {
  bg: "#0B0B0D",
  surface: "#141417",
  surface2: "#1C1C21",
  border: "rgba(255,255,255,0.08)",
  borderStrong: "rgba(255,255,255,0.16)",
  text: "#EDEDEF",
  textMuted: "#A1A1AA",
  accent: "#C8F031",
  accentInk: "#0B0B0D",
  green: "#2FBF71",
  amber: "#F5A524",
  red: "#E5484D",
} as const;

export const light = {
  bg: "#FAFAF7",
  surface: "#FFFFFF",
  surface2: "#F1F1EC",
  border: "rgba(17,17,19,0.10)",
  borderStrong: "rgba(17,17,19,0.22)",
  text: "#111113",
  textMuted: "#55555D",
  accent: "#5E7A00",
  accentInk: "#FFFFFF",
  green: "#1D7A49",
  amber: "#8F5B00",
  red: "#C0262D",
} as const;

export const layerColors = {
  command: "#94A3B8",
  sense: "#22D3EE",
  diagnose: "#A78BFA",
  fix: "#C8F031",
  grow: "#F472B6",
  ship: "#2DD4BF",
} as const;

export const typeScale = [12, 13, 14, 16, 20, 24, 32, 48, 72] as const;
export const space = [4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 96] as const;
export const radius = { card: 10, control: 8, pill: 999 } as const;
export const motion = {
  fast: 150,
  base: 200,
  slow: 250,
  easeOut: "cubic-bezier(0.22, 1, 0.36, 1)",
  easeIn: "cubic-bezier(0.4, 0, 1, 1)",
  spring: { stiffness: 400, damping: 32 },
} as const;

export type Theme = typeof dark;
