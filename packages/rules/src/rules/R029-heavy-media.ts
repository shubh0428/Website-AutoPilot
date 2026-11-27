// R029: oversized images, images below the fold without lazy loading, and videos that load in full on open.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome } from "./define";

export const R029 = defineRule("R029", (ctx) => {
  const findings: RuleFinding[] = [];
  for (const page of ctx.crawl.pages) {
    if (page.status >= 400) continue;
    const cap = page.rendered ?? page.raw;
    const images = cap.images;
    const lazy = images.filter((i) => i.loading === "lazy").length;
    const oversized = images.filter(
      (i) =>
        i.naturalWidth !== undefined &&
        i.renderedWidth !== undefined &&
        i.renderedWidth > 0 &&
        i.naturalWidth > 2.5 * i.renderedWidth,
    );
    const eager = images.filter((i) => i.belowFold === true && i.loading !== "lazy");
    const heavyVideos = cap.videos.filter((v) => v.preload === "auto" || (v.autoplay && !v.poster));
    const numbers = {
      images: images.length,
      oversized: oversized.length,
      lazy,
      belowFoldNotLazy: eager.length,
      heavyVideos: heavyVideos.length,
    };
    const add = (severity: RuleFinding["severity"], titlePlain: string, label: string, examples: string[]) =>
      findings.push({
        pageUrl: page.url,
        severity,
        titlePlain,
        evidence: {
          urls: [page.url],
          snippets: examples.slice(0, 5).map((text) => ({ label, text })),
          numbers,
          verified: true,
        },
      });
    if (oversized.length > 0) {
      add(
        oversized.length >= 10 ? "high" : "medium",
        `${oversized.length} of ${images.length} images ${oversized.length === 1 ? "is" : "are"} much bigger than the size shown on screen`,
        "Oversized image",
        oversized.map((i) => `${i.src} (${i.naturalWidth}px wide, shown at ${i.renderedWidth}px)`),
      );
    }
    if (eager.length > 0) {
      add(
        eager.length >= 10 ? "medium" : "low",
        `${eager.length} ${eager.length === 1 ? "image" : "images"} further down the page ${eager.length === 1 ? "loads" : "load"} right away instead of when needed (${lazy} of ${images.length} lazy loaded)`,
        "Image loaded right away",
        eager.map((i) => i.src),
      );
    }
    if (heavyVideos.length > 0) {
      add(
        "medium",
        `${heavyVideos.length} ${heavyVideos.length === 1 ? "video starts" : "videos start"} loading in full as soon as the page opens`,
        "Video",
        heavyVideos.map(
          (v) =>
            `${v.src ?? "inline video"}${v.autoplay ? ", autoplay" : ""}${v.preload ? `, preload=${v.preload}` : ""}${v.poster ? "" : ", no poster image"}`,
        ),
      );
    }
  }
  return outcome(findings);
});
