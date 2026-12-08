"use client";
import { ArrowLeft, ArrowRight, Check, SkipForward, TriangleAlert } from "lucide-react";
import type { MotionChoice, PageSection, SectionBrief, SectionCopy, SlotChoice } from "@autopilot/core";
import { Button } from "@/components/ui/button";
import { BriefCopy } from "./brief-copy";
import { BriefImages } from "./brief-images";
import { BriefMotion } from "./brief-motion";
import {
  FIELD,
  clearMark,
  withSlotChoice,
  type AssetView,
  type BriefField,
  type BriefWarning,
  type DirectionOption,
  type ImageKeyAccess,
  type SectionPrefill,
} from "./brief-state";

/**
 * One part of the page, on its own card. Never the whole page as one long form: a person answers
 * four short questions far more often than they fill in forty fields.
 *
 * Everything typed here is saved as it is typed, so closing the browser loses nothing.
 */

const NAMED_FROM: Record<PageSection["namedFrom"], string> = {
  heading: "Named after its own heading on your page.",
  label: "Named after the label it carries in your page's code.",
  shape: "Named after what is inside it, because it has no heading.",
  position: "We could not find a name for this part, so this is simply where it sits.",
};

export function BriefSection({
  siteId,
  path,
  section,
  added,
  index,
  total,
  direction,
  brief,
  prefill,
  assets,
  imageKey,
  canStructure,
  canEdit,
  warnings,
  saving,
  saved,
  onChange,
  onNewAsset,
  onBack,
  onNext,
}: {
  siteId: string;
  path: string;
  section: PageSection;
  /** True when the client asked for this band themselves, so there is nothing on the page to show. */
  added: boolean;
  index: number;
  total: number;
  direction: DirectionOption | null;
  brief: SectionBrief;
  prefill: SectionPrefill | undefined;
  assets: AssetView[];
  imageKey: ImageKeyAccess;
  canStructure: boolean;
  canEdit: boolean;
  warnings: BriefWarning[];
  saving: boolean;
  saved: boolean;
  onChange: (next: SectionBrief) => void;
  onNewAsset: (asset: AssetView) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const origin = prefill?.origin ?? {};

  // When the words come back sorted into fields they are the client's own, so our marks come off.
  const setCopy = (copy: SectionCopy, edited?: BriefField) =>
    onChange({
      ...brief,
      copy,
      skipped: false,
      prefilled: edited ? clearMark(brief, edited) : brief.prefilled.filter((f) => !f.startsWith("copy.")),
    });

  const setMotion = (motion: MotionChoice) =>
    onChange({ ...brief, motion, skipped: false, prefilled: clearMark(brief, FIELD.motion) });

  const setSlot = (choice: SlotChoice) => onChange({ ...withSlotChoice(brief, choice), skipped: false });

  const toggleSkip = () => onChange({ ...brief, skipped: !brief.skipped });

  return (
    <article className="flex flex-col gap-5 rounded-[10px] border border-line bg-surface p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-[12px] text-muted">
            Part {index + 1} of {total}
          </p>
          <h3 className="text-[18px] leading-6 font-semibold">{section.name}</h3>
          <p className="text-[12px] text-muted">
            {added ? "You added this part. It is not on your site today." : NAMED_FROM[section.namedFrom]}
          </p>
        </div>
        <p className="text-[12px] text-muted" aria-live="polite">
          {saving ? "Saving" : saved ? "Saved" : ""}
        </p>
      </header>

      <div className="h-1 w-full overflow-hidden rounded-[2px] bg-surface-2">
        <div
          className="h-full bg-accent"
          style={{ width: `${Math.round(((index + 1) / Math.max(1, total)) * 100)}%` }}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <div className="flex flex-col gap-2">
          <div className="flex h-32 flex-col justify-center gap-2 rounded-[8px] border border-dashed border-line bg-surface-2 px-3">
            <span className="h-2 w-2/3 rounded-[3px] bg-fg/20" />
            <span className="h-2 w-1/2 rounded-[3px] bg-fg/15" />
            <span className="h-10 w-full rounded-[4px] bg-fg/10" />
          </div>
          <p className="text-[11px] leading-4 text-muted">
            {direction
              ? `A placeholder for this part in ${direction.name}. We have not built it yet, so this is not a picture of your page.`
              : "A placeholder for this part. We have not built it yet, so this is not a picture of your page."}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <h4 className="text-[14px] font-semibold">{added ? "What is here today" : "What it says now"}</h4>
          {added ? (
            <p className="text-[13px] text-muted">
              Nothing yet. This part is new, so there is nothing of yours to replace: everything you say
              here is what it will be built from.
            </p>
          ) : (
            <>
              {section.text.trim() ? (
                <div className="max-h-32 overflow-y-auto rounded-[8px] border border-line bg-surface-2 p-3 text-[13px] leading-5 text-muted">
                  {section.text.trim()}
                </div>
              ) : (
                <p className="text-[13px] text-muted">There are no words in this part today.</p>
              )}
              <p className="text-[12px] text-muted">
                {section.images.length
                  ? `${section.images.length} picture${section.images.length === 1 ? "" : "s"} in it today.`
                  : "No pictures in it today."}
                {section.hasMotion ? " Something in it already moves." : ""}
              </p>
            </>
          )}
        </div>
      </div>

      {brief.skipped ? (
        <div className="rounded-[8px] border border-line bg-surface-2 p-3">
          <p className="text-[13px]">
            This part stays exactly as it is. We will not touch its words, its pictures or how it moves.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <BriefCopy
            siteId={siteId}
            sectionName={section.name}
            copy={brief.copy}
            prefilled={brief.prefilled}
            origin={origin}
            placeholders={prefill?.placeholders}
            canStructure={canStructure}
            canEdit={canEdit}
            imageKey={imageKey}
            onChange={setCopy}
          />

          <BriefImages
            siteId={siteId}
            path={path}
            section={section}
            brief={brief}
            assets={assets}
            imageKey={imageKey}
            canEdit={canEdit}
            request={brief.copy?.imageRequest ?? ""}
            onChoose={setSlot}
            onNewAsset={onNewAsset}
          />

          <BriefMotion
            value={brief.motion}
            onChange={setMotion}
            canEdit={canEdit}
            hasMotionToday={section.hasMotion}
            prefilled={brief.prefilled.includes(FIELD.motion)}
          />
        </div>
      )}

      {warnings.length ? (
        <ul className="flex flex-col gap-2">
          {warnings.map((warning) => (
            <li
              key={warning.id}
              className="flex gap-2 rounded-[8px] border border-warn/50 bg-surface-2 p-3 text-[13px]"
            >
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" strokeWidth={1.75} />
              <span>{warning.text}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
            Back
          </Button>
          <Button variant="secondary" onClick={toggleSkip} disabled={!canEdit}>
            {brief.skipped ? (
              <Check aria-hidden className="size-4" strokeWidth={1.75} />
            ) : (
              <SkipForward aria-hidden className="size-4" strokeWidth={1.75} />
            )}
            {brief.skipped ? "Change this part after all" : "Leave this part as it is"}
          </Button>
        </div>
        <Button variant="primary" onClick={onNext}>
          {index + 1 === total ? "See the whole brief" : "Next part"}
          <ArrowRight aria-hidden className="size-4" strokeWidth={1.75} />
        </Button>
      </footer>
    </article>
  );
}
