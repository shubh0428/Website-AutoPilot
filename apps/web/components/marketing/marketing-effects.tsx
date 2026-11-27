"use client";
import { useEffect } from "react";

// Signs that the visitor is about to move down the page.
const INTENT = ["scroll", "wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * Loads the scroll effects (Lenis, GSAP ScrollTrigger, Motion) on the first sign that the visitor is about to
 * scroll, so they never compete with the first paint or hydration. A page opened part way down starts them
 * straight away. Skipped entirely under prefers-reduced-motion.
 */
export function MarketingEffects() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    const start = () => {
      for (const e of INTENT) window.removeEventListener(e, start);
      void import("./scroll-effects").then(({ startScrollEffects }) => {
        if (!cancelled) stop = startScrollEffects();
      });
    };
    if (window.scrollY > 0) start();
    else for (const e of INTENT) window.addEventListener(e, start, { once: true, passive: true });
    return () => {
      cancelled = true;
      for (const e of INTENT) window.removeEventListener(e, start);
      stop?.();
    };
  }, []);
  return null;
}
