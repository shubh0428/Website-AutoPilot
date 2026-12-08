"use client";
import { useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, Plus, Undo2, X } from "lucide-react";
import type { PageSection } from "@autopilot/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { bandShape, type BandRow } from "./brief-state";

/**
 * The whole job on one screen, before a single question is asked.
 *
 * Every band on the page is here, in the order it will be worked through, each one already marked
 * as something we are rewriting or something we are leaving exactly as it is. Nothing is marked by
 * name: the marks come from what the crawler measured. The client changes any of them, moves bands
 * around, takes one out or adds one that is not on the site yet, and only then starts answering.
 */

const SELECT =
  "h-9 rounded-[8px] border border-line bg-surface-2 px-2.5 text-[16px] text-fg hover:border-line-strong md:text-[14px] touch-target";

const INPUT =
  "h-9 w-full rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong md:text-[14px]";

/** The widest a band's own picture needs to be to stand in as its thumbnail. */
const THUMB_WIDTH = 112;

/**
 * What the band looks like, in one small square. A picture that is already in it wherever there is
 * one, and a drawing of its shape where there is not. Nothing moves.
 */
function Thumbnail({ section, added }: { section: PageSection; added: boolean }) {
  const picture = section.images.find((image) => image.src);
  const shape = bandShape(section);
  const lines = added ? 0 : Math.min(3, Math.max(1, Math.round(shape.words / 12)));

  if (picture)
    return (
      <img
        src={picture.src}
        alt=""
        loading="lazy"
        width={THUMB_WIDTH}
        className="h-16 w-28 shrink-0 rounded-[6px] border border-line object-cover"
      />
    );

  return (
    <span
      aria-hidden
      className="flex h-16 w-28 shrink-0 flex-col justify-center gap-1.5 rounded-[6px] border border-line bg-surface-2 px-2"
    >
      {section.imageSlots > 0 ? <span className="h-6 w-full rounded-[3px] bg-fg/10" /> : null}
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className={cn("h-1.5 rounded-[2px] bg-fg/15", i === 0 ? "w-3/4" : "w-1/2")} />
      ))}
      {added ? <span className="h-1.5 w-2/3 rounded-[2px] border border-dashed border-line" /> : null}
    </span>
  );
}

function MarkButton({
  active,
  label,
  disabled,
  onClick,
}: {
  active: boolean;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "touch-target rounded-[8px] border px-3 py-1.5 text-[13px] disabled:cursor-not-allowed disabled:opacity-60",
        active ? "border-accent bg-surface-2 font-medium text-fg" : "border-line text-muted hover:text-fg",
      )}
    >
      {label}
    </button>
  );
}

export function BriefBands({
  rows,
  removed,
  sectionTypes,
  canEdit,
  saving,
  saved,
  onMark,
  onMove,
  onRemove,
  onRestore,
  onAdd,
  onStart,
}: {
  rows: BandRow[];
  /** Bands the crawler found that the client has taken out, so a mistake can be undone. */
  removed: PageSection[];
  sectionTypes: { id: string; name: string }[];
  canEdit: boolean;
  saving: boolean;
  saved: boolean;
  onMark: (key: string, mark: "brief" | "leave") => void;
  onMove: (key: string, by: number) => void;
  onRemove: (key: string) => void;
  onRestore: (key: string) => void;
  onAdd: (name: string, sectionType: string | null) => void;
  onStart: () => void;
}) {
  const [name, setName] = useState("");
  const [sectionType, setSectionType] = useState("");

  const briefing = rows.filter((row) => row.mark === "brief").length;

  function add() {
    const wanted = name.trim();
    if (!wanted) return;
    onAdd(wanted.slice(0, 80), sectionType || null);
    setName("");
    setSectionType("");
  }

  return (
    <section className="flex flex-col gap-5 rounded-[10px] border border-line bg-surface p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-[18px] leading-6 font-semibold">The whole job, before you start</h3>
          <p className="text-[13px] text-muted">
            These are the bands on this page, top to bottom. We have marked the ones worth rewriting and
            the ones that are better left alone. Change any mark, move a band, take one out or add one that
            is not there yet. You only answer questions about the bands you are briefing.
          </p>
        </div>
        <p className="text-[12px] text-muted" aria-live="polite">
          {saving ? "Saving" : saved ? "Saved" : ""}
        </p>
      </header>

      <p className="text-[13px] font-medium" aria-live="polite">
        Briefing {briefing} of {rows.length} band{rows.length === 1 ? "" : "s"}.
      </p>

      <ol className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <li
            key={row.key}
            className="flex flex-wrap items-center gap-3 rounded-[8px] border border-line bg-surface-2 p-2"
          >
            <Thumbnail section={row.section} added={row.added} />

            <div className="flex min-w-[160px] flex-1 flex-col gap-0.5">
              <span className="text-[14px] font-medium">{row.section.name}</span>
              <span className="text-[12px] text-muted">
                {row.added
                  ? "You added this band. It is not on your site today."
                  : row.section.text.trim()
                    ? `${row.section.text.trim().slice(0, 90)}${row.section.text.trim().length > 90 ? "..." : ""}`
                    : "There are no words in this band today."}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <MarkButton
                active={row.mark === "brief"}
                label="Brief this"
                disabled={!canEdit}
                onClick={() => onMark(row.key, "brief")}
              />
              <MarkButton
                active={row.mark === "leave"}
                label="Leave as is"
                disabled={!canEdit}
                onClick={() => onMark(row.key, "leave")}
              />
              <button
                type="button"
                disabled={!canEdit || index === 0}
                onClick={() => onMove(row.key, -1)}
                aria-label={`Move ${row.section.name} up`}
                className="touch-target rounded-[8px] border border-line p-1.5 text-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronUp aria-hidden className="size-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                disabled={!canEdit || index === rows.length - 1}
                onClick={() => onMove(row.key, 1)}
                aria-label={`Move ${row.section.name} down`}
                className="touch-target rounded-[8px] border border-line p-1.5 text-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronDown aria-hidden className="size-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => onRemove(row.key)}
                aria-label={`Take ${row.section.name} off this page`}
                className="touch-target rounded-[8px] border border-line p-1.5 text-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
              >
                <X aria-hidden className="size-4" strokeWidth={1.75} />
              </button>
            </div>
          </li>
        ))}
      </ol>

      {removed.length ? (
        <div className="flex flex-col gap-2 rounded-[8px] border border-line p-3">
          <p className="text-[13px] font-medium">Bands you have taken off this page</p>
          <ul className="flex flex-wrap gap-2">
            {removed.map((section) => (
              <li key={section.key}>
                <Button variant="ghost" size="sm" disabled={!canEdit} onClick={() => onRestore(section.key)}>
                  <Undo2 aria-hidden className="size-4" strokeWidth={1.75} />
                  Put {section.name} back
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-[8px] border border-line p-3">
        <p className="text-[13px] font-medium">Add a band that is not on this page yet</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-[12px] text-muted">
            What would you call it
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                }
              }}
              disabled={!canEdit}
              className={INPUT}
              placeholder="In your own words, for example where to find us"
            />
          </label>
          {sectionTypes.length ? (
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              What kind of band is it
              <select
                value={sectionType}
                onChange={(event) => setSectionType(event.target.value)}
                disabled={!canEdit}
                className={SELECT}
              >
                <option value="">I am not sure</option>
                {sectionTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button variant="secondary" disabled={!canEdit || !name.trim()} onClick={add}>
            <Plus aria-hidden className="size-4" strokeWidth={1.75} />
            Add this band
          </Button>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-[12px] text-muted">
          {briefing
            ? `We will ask about ${briefing} band${briefing === 1 ? "" : "s"} and leave the rest exactly as they are.`
            : "Nothing is marked for briefing yet, so there is nothing to ask you about."}
        </p>
        <Button variant="primary" disabled={!briefing} onClick={onStart}>
          Start briefing
          <ArrowRight aria-hidden className="size-4" strokeWidth={1.75} />
        </Button>
      </footer>
    </section>
  );
}
