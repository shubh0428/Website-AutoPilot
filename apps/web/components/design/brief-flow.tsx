"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { AddedBand, BandMark, PageStructure, SectionBrief } from "@autopilot/core";
import {
  chooseDirection,
  loadBriefFlow,
  rejectDirections,
  saveBandPlan,
  saveCurrentSection,
  saveSectionAnswer,
  submitBrief,
} from "@/app/(app)/[org]/sites/[siteId]/design/brief-actions";
import { useToast } from "@/components/toast";
import { cn } from "@/components/ui/cn";
import { BriefBands } from "./brief-bands";
import { BriefDirection } from "./brief-direction";
import { BriefReview } from "./brief-review";
import { BriefSection } from "./brief-section";
import {
  answerFor,
  applyPrefill,
  bandRows,
  emptySectionBrief,
  keysOf,
  moveKey,
  nextAddedKey,
  pageBytes,
  resumeIndex,
  sectionBytes,
  sectionWarnings,
  walkOf,
  type AssetView,
  type BriefFlowData,
  type DirectionOption,
  type SectionPrefill,
} from "./brief-state";

/**
 * The brief for one page: pick a look, see the whole job as a list of bands, answer one band at a
 * time, then look at the lot and send it.
 *
 * The list comes before the first question on purpose. A person who can see twelve bands and the
 * two we are leaving alone knows what they have taken on; a person handed question one does not.
 */

/** Long enough that typing is not sent letter by letter, short enough to survive a closed tab. */
const SAVE_DELAY_MS = 600;

type Step = "direction" | "bands" | "sections" | "review";

function Skeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <div className="h-5 w-56 rounded-[6px] bg-surface-2" />
      <div className="h-3 w-80 rounded-[6px] bg-surface-2" />
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-[420px] rounded-[10px] border border-line bg-surface-2" />
        ))}
      </div>
    </div>
  );
}

export function BriefFlow({
  siteId,
  page,
  canEdit,
}: {
  siteId: string;
  page: PageStructure;
  canEdit: boolean;
}) {
  const sections = useMemo(() => [...page.sections].sort((a, b) => a.order - b.order), [page.sections]);

  const [data, setData] = useState<BriefFlowData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, SectionBrief>>({});
  const [directions, setDirections] = useState<DirectionOption[]>([]);
  const [direction, setDirection] = useState<DirectionOption | null>(null);
  const [prefill, setPrefill] = useState<Record<string, SectionPrefill>>({});
  const [assets, setAssets] = useState<AssetView[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [bandOrder, setBandOrder] = useState<string[]>([]);
  const [addedBands, setAddedBands] = useState<AddedBand[]>([]);
  const [step, setStep] = useState<Step>("direction");
  const [index, setIndex] = useState(0);
  const [picking, setPicking] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [shown, setShown] = useState(false);
  const [skeleton, setSkeleton] = useState(true);

  // The real content fades in over the skeleton, which stays underneath until the fade is done.
  useEffect(() => {
    if (!data) return;
    const frame = requestAnimationFrame(() => setShown(true));
    const settled = setTimeout(() => setSkeleton(false), 200);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settled);
    };
  }, [data]);

  const pending = useRef<{ key: string; answer: SectionBrief } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useToast();
  const router = useRouter();

  // One round trip fills the whole flow, so the skeleton has one thing to wait on.
  useEffect(() => {
    let live = true;
    void (async () => {
      const res = await loadBriefFlow(siteId, page.path);
      if (!live) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const loaded = res.data;
      setData(loaded);
      setAnswers(loaded.brief.answers);
      setDirections(loaded.directions);
      setPrefill(loaded.prefill);
      setAssets(loaded.assets);
      setRejected(loaded.brief.rejectedDirections);
      setBandOrder(loaded.brief.bandOrder);
      setAddedBands(loaded.brief.addedBands);
      const chosen = loaded.brief.directionId
        ? (loaded.directions.find((d) => d.id === loaded.brief.directionId) ?? null)
        : null;
      setDirection(chosen);
      if (chosen) {
        // Somebody part way through a question goes back to that question; everybody else sees the
        // whole job first.
        const walk = walkOf(
          bandRows(
            sections,
            { bandOrder: loaded.brief.bandOrder, addedBands: loaded.brief.addedBands },
            loaded.brief.answers,
          ),
        );
        if (loaded.brief.status !== "in_progress") setStep("review");
        else setStep(loaded.brief.currentSection ? "sections" : "bands");
        setIndex(resumeIndex(walk, loaded.brief));
      }
    })();
    return () => {
      live = false;
    };
  }, [page.path, sections, siteId]);

  const rows = useMemo(
    () => bandRows(sections, { bandOrder, addedBands }, answers),
    [addedBands, answers, bandOrder, sections],
  );
  const walk = useMemo(() => walkOf(rows), [rows]);
  const removed = useMemo(
    () => (bandOrder.length ? sections.filter((s) => !bandOrder.includes(s.key)) : []),
    [bandOrder, sections],
  );

  const flush = useCallback(async () => {
    clearTimeout(timer.current ?? undefined);
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    setSaving(true);
    const res = await saveSectionAnswer(siteId, page.path, next.key, next.answer, next.key);
    setSaving(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setSaved(true);
  }, [page.path, siteId, toast]);

  // A closed tab or a switch to another window writes whatever is waiting before it goes.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  const queueSave = useCallback(
    (key: string, answer: SectionBrief) => {
      pending.current = { key, answer };
      setSaved(false);
      clearTimeout(timer.current ?? undefined);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush],
  );

  // What we filled in for a part is written the first time that part is opened, so the marks on
  // those fields survive a reload the same way the client's own words do. Somebody who cannot edit
  // still sees it, they just do not write it back.
  useEffect(() => {
    if (step !== "sections") return;
    const section = walk[index];
    if (!section || answers[section.key]) return;
    const filled = applyPrefill(emptySectionBrief(), prefill[section.key]);
    if (!filled.prefilled.length) return;
    setAnswers((before) => ({ ...before, [section.key]: filled }));
    if (canEdit) queueSave(section.key, filled);
  }, [answers, canEdit, index, prefill, queueSave, step, walk]);

  const goTo = useCallback(
    async (next: number) => {
      await flush();
      setIndex(next);
      const key = walk[next]?.key ?? null;
      if (canEdit && key) void saveCurrentSection(siteId, page.path, key);
    },
    [canEdit, flush, page.path, siteId, walk],
  );

  /** The order and the added bands are one saved thing, so they are written together. */
  const savePlan = useCallback(
    async (order: string[], added: AddedBand[]) => {
      setBandOrder(order);
      setAddedBands(added);
      if (!canEdit) return;
      setSaved(false);
      setSaving(true);
      const res = await saveBandPlan(siteId, page.path, order, added);
      setSaving(false);
      if (!res.ok) {
        toast.show({ message: res.error, tone: "error" });
        return;
      }
      setBandOrder(res.data.bandOrder);
      setAddedBands(res.data.addedBands);
      setSaved(true);
    },
    [canEdit, page.path, siteId, toast],
  );

  function markBand(key: string, mark: BandMark) {
    const next: SectionBrief = { ...answerFor(answers, key), mark };
    setAnswers((before) => ({ ...before, [key]: next }));
    if (canEdit) queueSave(key, next);
  }

  function moveBand(key: string, by: number) {
    void savePlan(moveKey(keysOf(rows), key, by), addedBands);
  }

  function removeBand(key: string) {
    const order = keysOf(rows).filter((k) => k !== key);
    void savePlan(
      order,
      addedBands.filter((band) => order.includes(band.key)),
    );
  }

  /** A band put back goes where the crawler had it, between the bands it used to sit between. */
  function restoreBand(key: string) {
    const back = sections.find((s) => s.key === key);
    if (!back) return;
    const order = keysOf(rows);
    const after = order.findIndex((k) => {
      const found = sections.find((s) => s.key === k);
      return found ? found.order > back.order : false;
    });
    const next = [...order];
    next.splice(after < 0 ? next.length : after, 0, key);
    void savePlan(next, addedBands);
  }

  function addBand(name: string, sectionType: string | null) {
    const key = nextAddedKey([...sections.map((s) => s.key), ...addedBands.map((b) => b.key)]);
    void savePlan([...keysOf(rows), key], [...addedBands, { key, name, sectionType }]);
  }

  async function pick(directionId: string) {
    setPicking(directionId);
    const res = await chooseDirection(siteId, page.path, directionId);
    setPicking(null);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setPrefill(res.data.prefill);
    setDirection(directions.find((d) => d.id === directionId) ?? null);
    setStep("bands");
    setIndex(0);
  }

  async function reject() {
    setRejecting(true);
    const res = await rejectDirections(
      siteId,
      page.path,
      directions.map((d) => d.id),
    );
    setRejecting(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setDirections(res.data.directions);
    setRejected(res.data.rejected);
  }

  async function build() {
    setSubmitting(true);
    await flush();
    const res = await submitBrief(siteId, page.path);
    setSubmitting(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({ message: "Your brief is with the design team. This page moves on to building." });
    router.refresh();
  }

  if (error)
    return <p className="rounded-[10px] border border-line bg-surface p-4 text-[14px] text-muted">{error}</p>;

  // The skeleton stays underneath for the one frame it takes the real content to fade over it.
  if (!data) return <Skeleton />;

  const byId = new Map(assets.map((a) => [a.id, a]));
  const bytesOnPage = pageBytes(walk, answers, byId);
  const at = Math.min(index, Math.max(0, walk.length - 1));
  const section = walk[at];
  const brief = section ? answerFor(answers, section.key) : emptySectionBrief();
  const added = section ? (rows.find((row) => row.key === section.key)?.added ?? false) : false;

  return (
    <div className="grid grid-cols-1 grid-rows-1">
      {skeleton ? (
        <div className="col-start-1 row-start-1">
          <Skeleton />
        </div>
      ) : null}
      <div
        className={cn(
          "col-start-1 row-start-1 flex flex-col gap-6 transition-opacity duration-150",
          shown ? "opacity-100" : "opacity-0",
        )}
      >
        {!data.prefillFound && step === "sections" ? (
          <p className="rounded-[8px] border border-line bg-surface-2 p-3 text-[13px] text-muted">
            We have nothing on file for this kind of business and this kind of page yet, so none of the fields
            below are filled in for you. Everything here is yours to write.
          </p>
        ) : null}

        {step === "direction" ? (
          <BriefDirection
            sections={sections}
            directions={directions}
            canEdit={canEdit}
            picking={picking}
            rejecting={rejecting}
            rejectedCount={rejected.length}
            onPick={(id) => void pick(id)}
            onReject={() => void reject()}
          />
        ) : null}

        {step === "bands" ? (
          <BriefBands
            rows={rows}
            removed={removed}
            sectionTypes={data.sectionTypes}
            canEdit={canEdit}
            saving={saving}
            saved={saved}
            onMark={markBand}
            onMove={moveBand}
            onRemove={removeBand}
            onRestore={restoreBand}
            onAdd={addBand}
            onStart={() => {
              setStep("sections");
              void goTo(0);
            }}
          />
        ) : null}

        {step === "sections" && section ? (
          <BriefSection
            key={section.key}
            siteId={siteId}
            path={page.path}
            section={section}
            added={added}
            index={at}
            total={walk.length}
            direction={direction}
            brief={brief}
            prefill={prefill[section.key]}
            assets={assets}
            canStructure={data.canStructure}
            canEdit={canEdit}
            imageKey={data.imageKey}
            saving={saving}
            saved={saved}
            warnings={sectionWarnings({
              section,
              brief,
              assets: byId,
              bytesHere: sectionBytes(section, brief, byId),
              bytesOnPage,
            })}
            onChange={(next) => {
              setAnswers((before) => ({ ...before, [section.key]: next }));
              queueSave(section.key, next);
            }}
            onNewAsset={(asset) => setAssets((before) => [asset, ...before])}
            onBack={() => {
              if (at === 0) {
                void flush().then(() => setStep("bands"));
                return;
              }
              void goTo(at - 1);
            }}
            onNext={() => {
              if (at + 1 < walk.length) void goTo(at + 1);
              else void flush().then(() => setStep("review"));
            }}
          />
        ) : null}

        {step === "review" ? (
          <BriefReview
            sections={walk}
            answers={answers}
            assets={assets}
            cost={data.cost}
            canEdit={canEdit}
            submitting={submitting}
            onEdit={(next) => {
              setStep("sections");
              void goTo(next);
            }}
            onBack={() => {
              setStep("sections");
              void goTo(Math.max(0, walk.length - 1));
            }}
            onBuild={() => void build()}
          />
        ) : null}
      </div>
    </div>
  );
}
