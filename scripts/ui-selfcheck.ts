// UI self check (spec section 23.1, DESIGN.md section 6).
// Opens each route in Chromium at 390, 768 and 1440 px, saves screenshots to docs/screenshots/<phase>/,
// runs axe-core (fails on serious or critical), the interface guideline checks and the runtime slop checks.
//
// Usage: pnpm selfcheck --phase p0 --base http://localhost:3000 --routes /,/sign-in [--auth storage.json]
// --auth points to a Playwright storage state for signed in routes (scripts/lib/test-session.ts makes one).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const args = Object.fromEntries(
  process.argv.slice(2).reduce<string[][]>((acc, a, i, all) => {
    if (a.startsWith("--"))
      acc.push([a.slice(2), all[i + 1] && !all[i + 1]!.startsWith("--") ? all[i + 1]! : "1"]);
    return acc;
  }, []),
);

const phase = args.phase ?? "adhoc";
const base = (args.base ?? "http://localhost:3000").replace(/\/$/, "");
const routes = (args.routes ?? "/")
  .split(",")
  .map((r) => r.trim())
  .filter(Boolean);
const auth = args.auth;
const WIDTHS = [390, 768, 1440] as const;
const outDir = join("docs/screenshots", phase);
mkdirSync(outDir, { recursive: true });

interface Problem {
  route: string;
  width: number;
  check: string;
  detail: string;
}
const problems: Problem[] = [];
const warnings: Problem[] = [];
const shots: string[] = [];

async function guidelineChecks(page: Page, width: number) {
  return page.evaluate((w) => {
    const out: { check: string; detail: string; warn?: boolean }[] = [];
    const vp = document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "";
    if (/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(vp))
      out.push({ check: "zoom", detail: `viewport disables zoom: ${vp}` });

    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
    };
    const label = (el: Element) =>
      `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;

    // Mobile inputs at least 16 px.
    if (w <= 480) {
      for (const el of document.querySelectorAll(
        "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea",
      )) {
        if (!visible(el)) continue;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 16) out.push({ check: "input-font", detail: `${label(el)} font ${fs}px < 16px` });
      }
    }

    // Hit targets: 24 px everywhere, 44 px on touch layouts. Inline links inside text are exempt (WCAG 2.5.8).
    const min = w <= 480 ? 44 : 24;
    for (const el of document.querySelectorAll(
      "button, [role=button], a[href], input[type=checkbox], input[type=radio], select",
    )) {
      if (!visible(el)) continue;
      if (el.closest("[aria-hidden=true]")) continue;
      const cs = getComputedStyle(el);
      if (el.tagName === "A" && cs.display === "inline") continue;
      const r = el.getBoundingClientRect();
      if (r.height < min - 0.5 && r.width < min - 0.5)
        out.push({
          check: "hit-target",
          detail: `${label(el)} ${Math.round(r.width)}x${Math.round(r.height)} < ${min}px`,
        });
      else if (r.height < min - 0.5)
        out.push({
          check: "hit-target",
          detail: `${label(el)} height ${Math.round(r.height)} < ${min}px`,
          warn: w > 480,
        });
      if (el.tagName !== "A" && cs.touchAction !== "manipulation")
        out.push({ check: "touch-action", detail: `${label(el)} touch-action ${cs.touchAction}` });
    }

    // Never block paste.
    for (const el of document.querySelectorAll("[onpaste]"))
      out.push({ check: "paste", detail: `${label(el)} has onpaste` });

    // Runtime slop: two filled primary buttons side by side.
    for (const parent of new Set(
      [...document.querySelectorAll('[data-variant="primary"]')].map((e) => e.parentElement),
    )) {
      if (!parent) continue;
      const prim = [...parent.children].filter(
        (c) => c.getAttribute("data-variant") === "primary" && visible(c),
      );
      if (prim.length > 1)
        out.push({
          check: "slop-two-primary",
          detail: `${prim.length} primary buttons together: ${prim.map(label).join(", ")}`,
        });
    }

    // Runtime slop: type families in use (Geist and Geist Mono count as one family).
    const fams = new Set<string>();
    for (const el of document.querySelectorAll("body *")) {
      if (!el.childNodes.length || !visible(el)) continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!hasText) continue;
      const f = getComputedStyle(el).fontFamily.split(",")[0]!.replace(/["']/g, "").trim();
      fams.add(/geist/i.test(f) ? "Geist" : f);
    }
    if (fams.size > 2)
      out.push({ check: "slop-type-families", detail: `${fams.size} families: ${[...fams].join(", ")}` });

    // Runtime slop: tracked uppercase labels.
    let tracked = 0;
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (cs.textTransform === "uppercase" && parseFloat(cs.letterSpacing) > 0.5 && el.textContent?.trim())
        tracked++;
    }
    if (tracked > 0)
      out.push({ check: "slop-tracked-uppercase", detail: `${tracked} tracked uppercase labels` });

    // Runtime slop: everything centred.
    const blocks = [...document.querySelectorAll("main h1, main h2, main p")].filter(visible);
    const centred = blocks.filter((b) => getComputedStyle(b).textAlign === "center").length;
    if (blocks.length >= 6 && centred / blocks.length > 0.8)
      out.push({
        check: "slop-all-centred",
        detail: `${centred} of ${blocks.length} text blocks centred`,
        warn: true,
      });

    // Images need alt.
    for (const img of document.querySelectorAll("img:not([alt])"))
      out.push({ check: "img-alt", detail: (img as HTMLImageElement).src.slice(0, 80) });
    return out;
  }, width);
}

async function focusCheck(page: Page) {
  const results: string[] = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const visibleRing =
        (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) ||
        (cs.boxShadow && cs.boxShadow !== "none");
      return visibleRing
        ? null
        : `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}" has no visible focus ring`;
    });
    if (r) results.push(r);
  }
  return results;
}

async function main() {
  const browser = await chromium.launch();
  for (const width of WIDTHS) {
    const mobile = width <= 480;
    const context = await browser.newContext({
      viewport: { width, height: mobile ? 844 : 900 },
      deviceScaleFactor: 1,
      isMobile: mobile,
      hasTouch: mobile,
      storageState: auth,
    });
    // tsx (esbuild keepNames) wraps named functions with __name(); page.evaluate code needs the helper too.
    await context.addInitScript({ content: "window.__name = (f) => f;" });
    const page = await context.newPage();
    for (const route of routes) {
      const res = await page.goto(`${base}${route}`, { waitUntil: "networkidle" });
      if (!res || res.status() >= 400) {
        problems.push({ route, width, check: "http", detail: `status ${res?.status()}` });
        continue;
      }
      await page.waitForTimeout(400);
      // Dashboard routes carry an org slug and a site uuid; name them "site-<page>" instead.
      const named = route.replace(/^\/[^/]+\/sites\/[0-9a-f-]{36}/i, "/site");
      const slug =
        named === "/"
          ? "home"
          : named
              .replace(/^\//, "")
              .replace(/[^a-z0-9]+/gi, "-")
              .replace(/-+$/, "");
      const file = join(outDir, `${slug}-${width}.png`);
      await page.screenshot({ path: file, fullPage: true });
      shots.push(file);

      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      for (const v of axe.violations) {
        const item = {
          route,
          width,
          check: `axe:${v.id}`,
          detail: `${v.impact}: ${v.help} (${v.nodes.length} nodes) ${v.nodes[0]?.target.join(" ") ?? ""}`,
        };
        if (v.impact === "serious" || v.impact === "critical") problems.push(item);
        else warnings.push(item);
      }
      for (const g of await guidelineChecks(page, width)) {
        (g.warn ? warnings : problems).push({ route, width, check: g.check, detail: g.detail });
      }
      if (!mobile)
        for (const f of await focusCheck(page))
          problems.push({ route, width, check: "focus-visible", detail: f });
    }
    await context.close();
  }
  await browser.close();

  const report = {
    phase,
    base,
    routes,
    at: new Date().toISOString(),
    screenshots: shots,
    problems,
    warnings,
  };
  writeFileSync(join(outDir, "selfcheck.json"), JSON.stringify(report, null, 2));
  for (const w of warnings) console.warn(`WARN ${w.route} @${w.width} [${w.check}] ${w.detail}`);
  for (const p of problems) console.error(`FAIL ${p.route} @${p.width} [${p.check}] ${p.detail}`);
  console.info(
    `Self check: ${shots.length} screenshots in ${outDir}, ${problems.length} problems, ${warnings.length} warnings.`,
  );
  if (problems.length) process.exit(1);
}

void main();
