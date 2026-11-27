// R014: images without alt text. Uses the rendered page (fallback raw). Flags images with no alt
// attribute that are not decorative, and alt text that is just the file name. extract.ts treats
// alt="" as decorative, so an empty alt is accepted here.
import type { ImageInfo, RuleFinding } from "@autopilot/core";
import { defineRule, outcome } from "./define";
import { isLive, primary } from "./R003-broken-links";

function altIsFileName(img: ImageInfo): boolean {
  const alt = img.alt?.trim().toLowerCase();
  if (!alt) return false;
  let file: string;
  try {
    file = decodeURIComponent(new URL(img.src).pathname.split("/").pop() ?? "").toLowerCase();
  } catch {
    file = (img.src.split(/[?#]/)[0]?.split("/").pop() ?? "").toLowerCase();
  }
  const stem = file.replace(/\.[a-z0-9]+$/, "");
  return (
    (file !== "" && (alt === file || alt === stem)) ||
    /\.(?:jpe?g|png|webp|gif|svg|avif)$/.test(alt) ||
    /^(?:img|image|dsc|photo|pic)[-_ ]?\d+$/.test(alt)
  );
}

export const R014 = defineRule("R014", (ctx) => {
  const findings: RuleFinding[] = [];
  for (const page of ctx.crawl.pages.filter(isLive)) {
    const images = [...new Map(primary(page).images.map((i) => [i.src, i])).values()];
    const missing = images.filter((i) => i.alt === null && !i.decorative);
    const fileNames = images.filter(altIsFileName);
    const bad = missing.length + fileNames.length;
    if (bad === 0) continue;
    findings.push({
      pageUrl: page.url,
      severity: bad >= 5 ? "medium" : "low",
      titlePlain: `${bad === 1 ? "1 image" : `${bad} images`} on this page ${bad === 1 ? "has" : "have"} no real description, so search engines and screen readers cannot tell what ${bad === 1 ? "it shows" : "they show"}.`,
      evidence: {
        urls: [page.url],
        snippets: [
          ...(missing.length
            ? [
                {
                  label: "No alt text",
                  text: missing
                    .slice(0, 5)
                    .map((i) => i.src)
                    .join(", "),
                },
              ]
            : []),
          ...(fileNames.length
            ? [
                {
                  label: "Alt text is the file name",
                  text: fileNames
                    .slice(0, 5)
                    .map((i) => `${i.src}: ${i.alt}`)
                    .join(", "),
                },
              ]
            : []),
        ],
        numbers: { missingAlt: missing.length, fileNameAlt: fileNames.length, totalImages: images.length },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
