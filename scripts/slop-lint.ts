// Slop lint (spec section 23.1): fails the build on the banned "vibe coded" patterns.
// Source level checks over apps/web. Runtime checks live in scripts/ui-selfcheck.ts.
// Escape hatch for a reviewed exception: put `slop-ok: <reason>` on the same line.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

interface Finding {
  file: string;
  line: number;
  rule: string;
  text: string;
}

const ROOTS = ["apps/web/app", "apps/web/components"];
const EXT = /\.(tsx|ts|css|mdx)$/;

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e === "node_modules" || e.startsWith(".")) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (EXT.test(e) && !e.endsWith(".test.ts") && !e.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

const LINE_RULES: { id: string; re: RegExp; why: string; only?: RegExp }[] = [
  {
    id: "tracked-uppercase-label",
    re: /\buppercase\b[^"'`]*\btracking-(wide|wider|widest|\[)|\btracking-(wide|wider|widest|\[)[^"'`]*\buppercase\b/,
    why: "Tracked uppercase micro labels. Use sentence case.",
  },
  {
    id: "purple-blue-gradient",
    re: /(from|via|to)-(purple|violet|indigo|fuchsia)-\d+[^"'`]*(from|via|to)-(blue|sky|cyan|indigo|violet)-\d+|linear-gradient\([^)]*(#7c3aed|#8b5cf6|#6366f1|#a855f7|purple|violet)[^)]*(#3b82f6|#2563eb|blue)/i,
    why: "Default purple to blue gradient.",
  },
  { id: "glow-blob", re: /\bblur-(2xl|3xl|\[\d{2,}px\])\b/, why: "Glow blob. Use real imagery or nothing." },
  {
    id: "placeholder-copy",
    re: /lorem ipsum|empowering your|unlock the power|revolutioni[sz]e your|seamless(ly)? integrat|supercharge your|next[- ]level|game[- ]changer/i,
    why: "Placeholder or filler marketing copy.",
  },
  {
    id: "emoji-icon",
    re: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u,
    why: "Emoji used in UI. Use Lucide or an agent glyph.",
    only: /\.tsx$/,
  },
  {
    id: "raw-hex-colour",
    re: /(className=|style=\{\{)[^\n]*#[0-9a-fA-F]{3,8}\b/,
    why: "Raw hex colour in a component. Use tokens from DESIGN.md.",
    only: /\.tsx$/,
  },
  { id: "dash", re: /[\u2013\u2014]/, why: "Em or en dash." },
];

const findings: Finding[] = [];
const files = ROOTS.flatMap((r) => walk(r));
let backdropBlurCount = 0;
const fontFamilies = new Set<string>();

for (const file of files) {
  const src = readFileSync(file, "utf8");
  const lines = src.split("\n");
  lines.forEach((text, i) => {
    if (text.includes("slop-ok")) return;
    for (const r of LINE_RULES) {
      if (r.only && !r.only.test(file)) continue;
      if (r.re.test(text))
        findings.push({ file, line: i + 1, rule: r.id, text: `${r.why} ${text.trim().slice(0, 120)}` });
    }
    if (/\bbackdrop-blur\b/.test(text)) backdropBlurCount++;
    const ff = text.match(/font-family:\s*([^;]+);/);
    if (ff) fontFamilies.add(ff[1]!.split(",")[0]!.trim().replace(/["']/g, ""));
  });

  // Two primary buttons side by side: two primary controls within 6 lines of each other.
  const primaries: number[] = [];
  lines.forEach((text, i) => {
    if (/variant="primary"|data-variant="primary"/.test(text) && !text.includes("slop-ok")) primaries.push(i);
  });
  for (let k = 1; k < primaries.length; k++) {
    if (primaries[k]! - primaries[k - 1]! <= 6) {
      findings.push({
        file,
        line: primaries[k]! + 1,
        rule: "two-primary-buttons",
        text: "Two primary buttons side by side. Pair a primary with a secondary or ghost button.",
      });
    }
  }
}

if (backdropBlurCount > 2) {
  findings.push({
    file: "apps/web",
    line: 0,
    rule: "glassmorphism",
    text: `backdrop-blur used ${backdropBlurCount} times; at most 2 (sticky bars).`,
  });
}
const families = [...fontFamilies].filter((f) => !/^var\(/.test(f) && !/geist/i.test(f));
if (families.length > 1) {
  findings.push({
    file: "apps/web",
    line: 0,
    rule: "type-families",
    text: `Too many type families: ${families.join(", ")}`,
  });
}

if (findings.length) {
  for (const f of findings)
    console.error(`${relative(process.cwd(), f.file)}:${f.line} [${f.rule}] ${f.text}`);
  console.error(`\nSlop lint: ${findings.length} error(s).`);
  process.exit(1);
}
console.info(`Slop lint: 0 errors in ${files.length} files.`);
