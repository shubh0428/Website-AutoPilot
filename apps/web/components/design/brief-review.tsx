"use client";
import { ArrowLeft } from "lucide-react";
import type { PageSection, SectionBrief } from "@autopilot/core";
import { Button } from "@/components/ui/button";
import {
  SPEED_BUDGET_MS,
  answerFor,
  formatBytes,
  motionMeta,
  msForBytes,
  pageBytes,
  sectionBytes,
  slotsOf,
  type AssetView,
  type CostEstimate,
} from "./brief-state";

/**
 * The last card: every part of the page, what was asked for, and what was left blank. Nothing here
 * is a surprise by the time somebody reaches it, which is the point of asking one part at a time.
 */

function askedFor(brief: SectionBrief, assets: Map<string, AssetView>): string[] {
  if (brief.skipped) return ["Left exactly as it is."];
  const said: string[] = [];
  if (brief.copy?.rawOnly && brief.copy.raw) said.push(`In your words: ${brief.copy.raw.slice(0, 160)}`);
  if (brief.copy?.headline.trim()) said.push(`Main line: ${brief.copy.headline.trim()}`);
  if (brief.copy?.body.trim()) said.push(`Underneath: ${brief.copy.body.trim().slice(0, 160)}`);
  if (brief.copy?.toneWords.length) said.push(`Feel: ${brief.copy.toneWords.join(", ")}`);
  for (const choice of brief.images) {
    const asset = choice.assetId ? assets.get(choice.assetId) : null;
    const where =
      choice.source === "keep"
        ? "keeping what is there"
        : choice.source === "generated"
          ? "a picture made by us, labelled as made"
          : choice.source === "uploaded"
            ? "a picture you sent up"
            : "a picture already on your site";
    said.push(`Picture ${choice.slot + 1}: ${where}${asset?.alt ? `, ${asset.alt}` : ""}`);
  }
  const motion = motionMeta(brief.motion);
  if (motion) said.push(`Movement: ${motion.name}`);
  return said;
}

function leftBlank(section: PageSection, brief: SectionBrief): string[] {
  if (brief.skipped) return [];
  const gaps: string[] = [];
  if (!brief.copy || (!brief.copy.headline.trim() && !brief.copy.body.trim() && !brief.copy.raw))
    gaps.push("nothing said about the words");
  const slots = slotsOf(section).length;
  const chosen = brief.images.length;
  if (slots > chosen)
    gaps.push(`${slots - chosen} picture slot${slots - chosen === 1 ? "" : "s"} not chosen`);
  if (!brief.motion) gaps.push("no movement chosen");
  return gaps;
}

export function BriefReview({
  sections,
  answers,
  assets,
  cost,
  canEdit,
  submitting,
  onEdit,
  onBack,
  onBuild,
}: {
  sections: PageSection[];
  answers: Record<string, SectionBrief>;
  assets: AssetView[];
  cost: CostEstimate;
  canEdit: boolean;
  submitting: boolean;
  onEdit: (index: number) => void;
  onBack: () => void;
  onBuild: () => void;
}) {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const total = pageBytes(sections, answers, byId);
  const totalMs = msForBytes(total);
  // A picture we have never fetched has no size on record, and a figure that quietly leaves it out
  // would read as a promise we cannot keep.
  const unmeasured = sections.reduce((count, section) => {
    const brief = answerFor(answers, section.key);
    return (
      count +
      brief.images.filter((choice) => {
        const asset = choice.assetId ? byId.get(choice.assetId) : null;
        return asset ? asset.bytes === null : false;
      }).length
    );
  }, 0);

  return (
    <section aria-labelledby="review-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id="review-title" className="text-[16px] font-semibold">
          The whole brief
        </h3>
        <p className="max-w-[72ch] text-[14px] text-muted">
          Everything you asked for on this page, part by part, and anything still blank. Blank is allowed: we
          use what is on the page today where you have not said otherwise.
        </p>
      </div>

      <ol className="flex flex-col gap-3">
        {sections.map((section, index) => {
          const brief = answerFor(answers, section.key);
          const asked = askedFor(brief, byId);
          const gaps = leftBlank(section, brief);
          const weight = sectionBytes(section, brief, byId);
          return (
            <li key={section.key} className="rounded-[10px] border border-line bg-surface p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <p className="text-[14px] font-semibold">
                    {index + 1}. {section.name}
                  </p>
                  <p className="text-[12px] text-muted">
                    {weight ? `${formatBytes(weight)} of pictures` : "No pictures"}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => onEdit(index)}>
                  Change this part
                </Button>
              </div>
              {asked.length ? (
                <ul className="mt-2 flex flex-col gap-1 text-[13px]">
                  {asked.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[13px] text-muted">Nothing asked for yet.</p>
              )}
              {gaps.length ? (
                <p className="mt-2 text-[12px] text-muted">Left blank: {gaps.join(", ")}.</p>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-4">
        <h4 className="text-[14px] font-semibold">Before you send it</h4>
        <p className="text-[13px]">
          The pictures on this page come to {formatBytes(total)}, about {totalMs} ms of loading on the
          connection the speed check uses. The budget is {SPEED_BUDGET_MS} ms.
          {totalMs > SPEED_BUDGET_MS
            ? " We will compress them, and we will tell you if we cannot get under it."
            : " That is inside the budget."}
        </p>
        {unmeasured ? (
          <p className="text-[13px] text-muted">
            {unmeasured} of the pictures you chose have no size on record yet, so they are not in that figure.
            We measure them when we build.
          </p>
        ) : null}
        <p className="text-[13px]">
          {cost.measured
            ? `This run should cost about ${cost.usd.toFixed(2)} US dollars, the average of your last ${cost.runs} design run${cost.runs === 1 ? "" : "s"} on this site.`
            : `This run should cost about ${cost.usd.toFixed(2)} US dollars. We have not finished a design run on this site yet, so that is our standard figure rather than a measured one.`}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
          Back to the last part
        </Button>
        <Button variant="primary" onClick={onBuild} loading={submitting} disabled={!canEdit}>
          Send this to the design team
        </Button>
      </div>
    </section>
  );
}
