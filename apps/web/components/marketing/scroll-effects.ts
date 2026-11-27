// Scroll effects for the marketing page (spec section 24). Loaded lazily by marketing-effects.tsx after the
// page is idle. Lenis drives smooth scrolling, GSAP ScrollTrigger the scroll effects, Motion the small UI
// motion. Everything is progressive enhancement: the server rendered page is complete without this file,
// and gsap.matchMedia reverts every effect (pins included) when reduced motion is switched on.
import Lenis from "lenis";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { animate } from "motion/mini";

gsap.registerPlugin(ScrollTrigger);

// DESIGN.md section 3: enter with ease out, 150 to 250 ms.
const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/** Pinned, scroll driven layouts need room; smaller screens get the unpinned version of each effect. */
const WIDE = "(min-width: 1024px) and (min-height: 700px)";
const MOTION_OK = "(prefers-reduced-motion: no-preference)";

type Cleanup = (() => void) | void;

const all = <T extends HTMLElement = HTMLElement>(scope: ParentNode, selector: string) => [
  ...scope.querySelectorAll<T>(selector),
];

export function startScrollEffects(): () => void {
  const root = document.querySelector<HTMLElement>("[data-marketing]");
  if (!root) return () => {};
  const mm = gsap.matchMedia();
  // gsap.matchMedia only calls back while at least one condition matches, so the motion condition is what
  // switches everything on; turning on reduced motion reverts every effect, pins included.
  mm.add({ wide: WIDE, motion: MOTION_OK }, (ctx) => {
    const { wide, motion } = ctx.conditions as { wide: boolean; motion: boolean };
    if (!motion) return;
    root.setAttribute("data-fx-ready", "");

    const lenis = new Lenis({ anchors: true });
    lenis.on("scroll", ScrollTrigger.update);
    const raf = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(raf);
    gsap.ticker.lagSmoothing(0);

    // Created in page order so every pin spacer is measured before the triggers below it.
    const cleanups: Cleanup[] = [
      hero(root, wide),
      parallax(root),
      loop(root, wide),
      arc(root, wide),
      stack(root),
      zoom(root),
      marquee(root),
      tour(root, wide),
    ];
    ScrollTrigger.refresh();

    return () => {
      for (const c of cleanups) c?.();
      gsap.ticker.remove(raf);
      gsap.ticker.lagSmoothing(500, 33);
      lenis.destroy();
      root.removeAttribute("data-fx-ready");
    };
  });
  return () => mm.revert();
}

/** Hero: the heading pins while the supporting lines light up one by one. */
function hero(root: HTMLElement, wide: boolean): Cleanup {
  const section = root.querySelector<HTMLElement>('[data-fx="hero"]');
  if (!section) return;
  const heading = section.querySelector<HTMLElement>("[data-fx-heading]");
  // The first line stays lit so the hero reads well before any scrolling.
  const lines = all(section, "[data-fx-line]").slice(1);
  const css = getComputedStyle(root);
  const muted = css.getPropertyValue("--text-muted").trim();
  const lit = css.getPropertyValue("--text").trim();
  gsap.set(lines, { color: muted });

  if (wide) {
    const tl = gsap.timeline({
      scrollTrigger: { trigger: section, start: "top top", end: "+=70%", pin: true, scrub: 0.4 },
    });
    lines.forEach((line, i) => tl.to(line, { color: lit, duration: 1, ease: "none" }, i));
    if (heading)
      tl.to(heading, { scale: 0.94, transformOrigin: "0% 100%", duration: lines.length, ease: "none" }, 0);
    return;
  }
  for (const line of lines)
    gsap.to(line, {
      color: lit,
      ease: "none",
      scrollTrigger: { trigger: line, start: "top 85%", end: "top 55%", scrub: true },
    });
}

/** Bots vs humans: each layer moves at its own speed ([data-depth], negative moves against the scroll). */
function parallax(root: HTMLElement): Cleanup {
  const section = root.querySelector<HTMLElement>('[data-fx="parallax"]');
  if (!section) return;
  for (const layer of all(section, "[data-depth]")) {
    const shift = Number(layer.dataset.depth) * 160;
    gsap.fromTo(
      layer,
      { y: shift },
      {
        y: -shift,
        ease: "none",
        scrollTrigger: { trigger: section, start: "top bottom", end: "bottom top", scrub: true },
      },
    );
  }
}

/** The loop: scrolling moves a sample fix through the 6 stages; the log grows one line per stage. */
function loop(root: HTMLElement, wide: boolean): Cleanup {
  const section = root.querySelector<HTMLElement>('[data-fx="loop"]');
  if (!section) return;
  const rows = all(section, "[data-stage-row]");
  const logs = all(section, "[data-stage-log]");
  const segs = all(section, "[data-stage-seg]");
  const rail = section.querySelector<HTMLElement>("[data-loop-rail]");
  const fill = section.querySelector<HTMLElement>("[data-loop-fill]");
  const token = section.querySelector<HTMLElement>("[data-loop-token]");
  const list = rows[0]?.parentElement;
  if (!rows.length || !list) return;

  let active = -1;
  const show = (stage: number) => {
    if (stage === active) return;
    const from = active;
    active = stage;
    rows.forEach((r, k) => r.toggleAttribute("data-active", k === stage));
    segs.forEach((s, k) => s.toggleAttribute("data-on", k <= stage));
    logs.forEach((l, k) => {
      l.toggleAttribute("data-pending", k > stage);
      if (from >= 0 && k > from && k <= stage)
        animate(
          l,
          { opacity: [0, 1], transform: ["translateY(6px)", "translateY(0)"] },
          { duration: 0.22, ease: EASE_OUT },
        );
    });
  };
  show(0);
  const onUpdate = (st: ScrollTrigger) =>
    show(Math.min(rows.length - 1, Math.floor(st.progress * rows.length)));

  const tl = gsap.timeline({
    scrollTrigger: wide
      ? {
          trigger: section,
          start: "top top",
          end: () => `+=${window.innerHeight * 2}`,
          pin: true,
          scrub: 0.4,
          invalidateOnRefresh: true,
          onUpdate,
        }
      : { trigger: list, start: "top 60%", end: "bottom 60%", scrub: 0.4, onUpdate },
  });
  if (fill) tl.fromTo(fill, { scaleY: 0 }, { scaleY: 1, ease: "none" }, 0);
  if (token && rail)
    tl.fromTo(token, { y: 0 }, { y: () => rail.clientHeight - token.offsetHeight, ease: "none" }, 0);

  return () => {
    for (const el of [...rows, ...segs, ...logs]) {
      el.removeAttribute("data-active");
      el.removeAttribute("data-on");
      el.removeAttribute("data-pending");
    }
  };
}

/** Meet the agents: the sideways scroller becomes a pinned track whose cards ride an arc. */
function arc(root: HTMLElement, wide: boolean): Cleanup {
  const section = root.querySelector<HTMLElement>('[data-fx="arc"]');
  const scroller = section?.querySelector<HTMLElement>("[data-arc-scroller]");
  const track = section?.querySelector<HTMLElement>("[data-arc-track]");
  if (!wide || !section || !scroller || !track) return;
  const cards = all(track, "[data-arc-card]");
  section.setAttribute("data-fx-arc", "");
  scroller.scrollLeft = 0;

  const setY = cards.map((c) => gsap.quickSetter(c, "y", "px"));
  const setRotation = cards.map((c) => gsap.quickSetter(c, "rotation", "deg"));
  gsap.set(cards, { transformOrigin: "50% 100%" });
  // Distance from the viewport centre, in half viewports: 0 in the middle, 1 at either edge.
  const bend = () => {
    const left = track.getBoundingClientRect().left;
    const mid = window.innerWidth / 2;
    cards.forEach((c, i) => {
      const d = gsap.utils.clamp(-1.6, 1.6, (left + c.offsetLeft + c.offsetWidth / 2 - mid) / mid);
      setY[i]!(d * d * 70);
      setRotation[i]!(d * 9);
    });
  };
  const distance = () => Math.max(0, track.offsetWidth - section.clientWidth);
  gsap.to(track, {
    x: () => -distance(),
    ease: "none",
    onUpdate: bend,
    scrollTrigger: {
      trigger: section,
      start: "top top",
      end: () => `+=${distance()}`,
      pin: true,
      // The arc sits in a flex column, where ScrollTrigger turns pin spacing off by default.
      pinSpacing: true,
      scrub: 0.6,
      invalidateOnRefresh: true,
      onRefresh: bend,
    },
  });
  bend();

  return () => {
    section.removeAttribute("data-fx-arc");
    gsap.set(cards, { clearProps: "transform,transformOrigin" });
  };
}

/** Layers: sticky cards stack (CSS); each one settles back a little as the next arrives. */
function stack(root: HTMLElement): Cleanup {
  const cards = all(root, "[data-stack-card]");
  cards.slice(0, -1).forEach((card, i) =>
    gsap.to(card, {
      scale: 0.95,
      ease: "none",
      scrollTrigger: { trigger: cards[i + 1], start: "top bottom", end: "top 25%", scrub: true },
    }),
  );
}

/** Before and after: the cards tilt up and zoom into place. */
function zoom(root: HTMLElement): Cleanup {
  const cards = all(root, "[data-zoom-card]");
  if (!cards.length) return;
  gsap.fromTo(
    cards,
    { rotateX: 24, scale: 0.84, y: 64, transformOrigin: "50% 100%" },
    {
      rotateX: 0,
      scale: 1,
      y: 0,
      ease: "none",
      stagger: 0.15,
      scrollTrigger: { trigger: cards[0]!.parentElement, start: "top 95%", end: "top 40%", scrub: 0.4 },
    },
  );
}

/** Works with your stack: the rows of names slide sideways, in opposite directions. */
function marquee(root: HTMLElement): Cleanup {
  const section = root.querySelector<HTMLElement>('[data-fx="marquee"]');
  if (!section) return;
  for (const row of all(section, "[data-marquee-row]")) {
    const forward = Number(row.dataset.marqueeRow) > 0;
    gsap.fromTo(
      row,
      { xPercent: forward ? -30 : 0 },
      {
        xPercent: forward ? 0 : -30,
        ease: "none",
        scrollTrigger: { trigger: section, start: "top bottom", end: "bottom top", scrub: 0.3 },
      },
    );
  }
}

/** Dashboard tour: slides move through a fixed focus frame; the one inside it is full size and bright. */
function tour(root: HTMLElement, wide: boolean): Cleanup {
  const section = root.querySelector<HTMLElement>('[data-fx="tour"]');
  const scroller = section?.querySelector<HTMLElement>("[data-tour-scroller]");
  const track = section?.querySelector<HTMLElement>("[data-tour-track]");
  if (!wide || !section || !scroller || !track) return;
  const slides = all(track, "[data-tour-slide]");
  const shades = slides.map((s) => s.querySelector<HTMLElement>("[data-tour-shade]"));
  section.setAttribute("data-fx-tour", "");
  scroller.scrollLeft = 0;

  const setScale = slides.map((s) => gsap.quickSetter(s, "scale"));
  const setShade = shades.map((s) => (s ? gsap.quickSetter(s, "opacity") : undefined));
  const focus = () => {
    const mid = window.innerWidth / 2;
    slides.forEach((s, i) => {
      const r = s.getBoundingClientRect();
      const d = Math.min(1, Math.abs(r.left + r.width / 2 - mid) / s.offsetWidth);
      setScale[i]!(1 - d * 0.08);
      setShade[i]?.(d * 0.55);
    });
  };
  const distance = () => Math.max(0, track.offsetWidth - scroller.clientWidth);
  gsap.to(track, {
    x: () => -distance(),
    ease: "none",
    onUpdate: focus,
    scrollTrigger: {
      trigger: section,
      start: "top top",
      end: () => `+=${distance() * 1.2}`,
      pin: true,
      scrub: 0.6,
      invalidateOnRefresh: true,
      onRefresh: focus,
    },
  });
  focus();

  return () => {
    section.removeAttribute("data-fx-tour");
    gsap.set([...slides, ...shades.filter((s) => s !== null)], { clearProps: "transform,opacity" });
  };
}
