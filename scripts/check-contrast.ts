// CI: every text and background token pair passes WCAG AA (spec section 23.2).
import { contrastRatio, dark, light } from "@autopilot/ui";

type Pair = [fg: string, bg: string, min: number, label: string];
let failed = 0;
for (const [name, t] of [
  ["dark", dark],
  ["light", light],
] as const) {
  const pairs: Pair[] = [];
  for (const bg of ["bg", "surface", "surface2"] as const) {
    pairs.push([t.text, t[bg], 4.5, `text on ${bg}`]);
    pairs.push([t.textMuted, t[bg], 4.5, `text-muted on ${bg}`]);
    for (const c of ["green", "amber", "red", "accent"] as const)
      pairs.push([t[c], t[bg], 3, `${c} (UI and large text) on ${bg}`]);
  }
  pairs.push([t.accentInk, t.accent, 4.5, "accent-ink on accent"]);
  for (const c of ["green", "amber", "red"] as const)
    pairs.push([t[c], t.surface, 4.5, `${c} text on surface`]);
  for (const [fg, bg, min, label] of pairs) {
    const r = contrastRatio(fg, bg);
    if (r < min) {
      failed++;
      console.error(`FAIL ${name}: ${label} is ${r}:1, needs ${min}:1`);
    }
  }
}
if (failed) process.exit(1);
console.info("Contrast: every token pair passes WCAG AA.");
