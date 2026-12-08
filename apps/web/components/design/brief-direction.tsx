"use client";
import type { PageSection } from "@autopilot/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import type { DirectionOption } from "./brief-state";

/**
 * Three styles to look at before a single question is asked.
 *
 * Each one is a preview you can scroll, built from this direction's own rules and from the bands the
 * crawler found on this page. It is not a picture of the finished page and it says so, because a
 * mocked up screenshot that turns out to be nothing like the build is worse than no picture at all.
 */

const scale = (density: number): string =>
  density <= 3 ? "px-5 py-8" : density <= 6 ? "px-4 py-5" : "px-3 py-3";

function Band({
  section,
  direction,
  index,
}: {
  section: PageSection;
  direction: DirectionOption;
  index: number;
}) {
  const serif = /serif/i.test(direction.typePairing);
  const flipped = direction.variance >= 6 && index % 2 === 1;
  const shaded = index % 3 === 1;
  const hasPicture = section.imageSlots > 0 || section.images.length > 0;
  const fullBleed = hasPicture && /full bleed|edge to edge/i.test(direction.imageTreatment);
  const heading = section.headings[0] ?? section.name;
  const words = section.text.trim().slice(0, 160);

  return (
    <div className={cn("border-b border-line last:border-b-0", shaded ? "bg-surface-2" : "bg-surface")}>
      {fullBleed ? <div className="h-20 w-full bg-fg/10" /> : null}
      <div className={cn("flex gap-3", scale(direction.density), flipped ? "flex-row-reverse" : "flex-row")}>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="text-[10px] text-muted">{section.name}</p>
          <p className={cn("truncate text-[14px] font-semibold", serif && "font-serif")}>{heading}</p>
          {words ? <p className="line-clamp-3 text-[11px] leading-4 text-muted">{words}</p> : null}
          <span className="mt-1 h-1.5 w-16 rounded-[3px] bg-fg/25" />
        </div>
        {hasPicture && !fullBleed ? <div className="h-16 w-20 shrink-0 rounded-[4px] bg-fg/10" /> : null}
      </div>
    </div>
  );
}

export function BriefDirection({
  sections,
  directions,
  canEdit,
  picking,
  rejecting,
  rejectedCount,
  onPick,
  onReject,
}: {
  sections: PageSection[];
  directions: DirectionOption[];
  canEdit: boolean;
  picking: string | null;
  rejecting: boolean;
  rejectedCount: number;
  onPick: (directionId: string) => void;
  onReject: () => void;
}) {
  return (
    <section aria-labelledby="direction-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id="direction-title" className="text-[16px] font-semibold">
          Pick a look for this page first
        </h3>
        <p className="max-w-[72ch] text-[14px] text-muted">
          Three styles, chosen for the kind of business you are and the kind of page this is. Scroll each one.
          Once you pick, we ask you about this page one part at a time.
        </p>
      </div>

      {directions.length ? (
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {directions.map((direction) => (
            <article
              key={direction.id}
              className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface"
            >
              <div className="flex flex-col gap-1 border-b border-line p-3">
                <h4 className="text-[15px] font-semibold">{direction.name}</h4>
                <p className="text-[13px] text-muted">{direction.summary}</p>
                <p className="text-[12px] text-muted">{direction.reason}</p>
              </div>

              <p className="border-b border-line bg-surface-2 px-3 py-1.5 text-[11px] text-muted">
                A preview of the style on your own page. Not a picture of the finished page.
              </p>

              <div className="h-[380px] overflow-y-auto overscroll-contain">
                {sections.map((section, index) => (
                  <Band key={section.key} section={section} direction={direction} index={index} />
                ))}
              </div>

              <dl className="grid gap-1.5 border-t border-line p-3 text-[12px]">
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 text-muted">Type</dt>
                  <dd>{direction.typePairing}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 text-muted">Colour</dt>
                  <dd>{direction.colourApproach}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 text-muted">Spacing</dt>
                  <dd>{direction.spacingDensity}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 text-muted">Pictures</dt>
                  <dd>{direction.imageTreatment}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 text-muted">Movement</dt>
                  <dd>
                    {direction.motion <= 2
                      ? "Still, or close to it."
                      : direction.motion <= 6
                        ? "Gentle movement where it helps."
                        : "Plenty of movement."}
                  </dd>
                </div>
              </dl>

              <div className="border-t border-line p-3">
                <Button
                  variant="primary"
                  disabled={!canEdit || Boolean(picking)}
                  loading={picking === direction.id}
                  onClick={() => onPick(direction.id)}
                  className="w-full"
                >
                  Start the brief in this style
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="rounded-[10px] border border-line bg-surface p-4 text-[14px] text-muted">
          We have run out of styles to show for this page. Pick one of the ones you turned down, or tell us
          what you are after and we will add a new one.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={!canEdit || rejecting} loading={rejecting} onClick={onReject}>
          None of these
        </Button>
        <p className="text-[13px] text-muted">
          {rejectedCount
            ? `We will not offer the ${rejectedCount} you have already turned down again.`
            : "We will remember what you turn down and show you three others."}
        </p>
      </div>
    </section>
  );
}
