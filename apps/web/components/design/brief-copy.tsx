"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Mic, Square, Wand2 } from "lucide-react";
import type { SectionCopy } from "@autopilot/core";
import {
  structureSectionCopy,
  transcribeRecording,
} from "@/app/(app)/[org]/sites/[siteId]/design/brief-actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { FIELD, emptyCopy, type BriefField, type ImageKeyAccess, type PrefillOrigin } from "./brief-state";

/**
 * What this part of the page should say, spoken or typed.
 *
 * Both paths end in the same place. The browser shows the words as they are spoken, which costs
 * nothing and feels instant, then the recording is sent for an accurate transcript, and whichever
 * way the words arrived they go through one step that turns them into fields. If that step is not
 * confident, the words are shown as they were given and the card says so.
 */

const INPUT =
  "w-full rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] placeholder:text-muted focus:border-line-strong md:text-[14px]";

/** A minute of speech is plenty for one band, and it keeps the recording small enough to send. */
const MAX_RECORDING_MS = 60_000;

/** Long enough to be a pause in the typing rather than a gap between two words. */
const PAUSE_MS = 1500;

interface SpeechAlternative {
  transcript: string;
}
interface SpeechResult {
  readonly length: number;
  isFinal: boolean;
  [index: number]: SpeechAlternative;
}
interface SpeechResultList {
  readonly length: number;
  [index: number]: SpeechResult;
}
interface SpeechEvent {
  resultIndex: number;
  results: SpeechResultList;
}
interface SpeechRecogniser {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: (() => void) | null;
}
type SpeechRecogniserMaker = new () => SpeechRecogniser;

/** The live caption API is not in the TypeScript DOM types and is spelled two ways. */
function speechMaker(): SpeechRecogniserMaker | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecogniserMaker;
    webkitSpeechRecognition?: SpeechRecogniserMaker;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

async function toBase64(blob: Blob): Promise<string> {
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const step = 8192;
  for (let i = 0; i < buffer.length; i += step)
    binary += String.fromCharCode(...buffer.subarray(i, i + step));
  return btoa(binary);
}

function Mark({ origin }: { origin: PrefillOrigin | undefined }) {
  if (!origin) return null;
  return (
    <span className="rounded-[5px] border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
      {origin === "page" ? "Taken from your page as it is now" : "Filled in by us"}
    </span>
  );
}

export function BriefCopy({
  siteId,
  sectionName,
  copy,
  prefilled,
  origin,
  placeholders,
  canStructure,
  canEdit,
  imageKey,
  onChange,
}: {
  siteId: string;
  sectionName: string;
  copy: SectionCopy | null;
  prefilled: string[];
  origin: Record<string, PrefillOrigin>;
  /** The question an empty field asks, worked out from the band's own name. */
  placeholders?: Record<string, string>;
  canStructure: boolean;
  canEdit: boolean;
  imageKey: ImageKeyAccess;
  onChange: (copy: SectionCopy, edited?: BriefField) => void;
}) {
  const [spoken, setSpoken] = useState(copy?.raw ?? "");
  const [interim, setInterim] = useState("");
  const [recording, setRecording] = useState(false);
  const [working, setWorking] = useState<"" | "transcribing" | "structuring">("");
  const [note, setNote] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const listener = useRef<SpeechRecogniser | null>(null);
  const stopAt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useToast();

  const current = copy ?? emptyCopy();
  const marked = (field: BriefField): PrefillOrigin | undefined =>
    prefilled.includes(field) ? (origin[field] ?? "profile") : undefined;

  /** An empty field asks the client what to write; a filled one just shows an example. */
  const asks = (field: BriefField, example: string): string => placeholders?.[field] ?? example;

  useEffect(
    () => () => {
      clearTimeout(stopAt.current ?? undefined);
      listener.current?.stop();
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const edit = (patch: Partial<SectionCopy>, field: BriefField) => onChange({ ...current, ...patch }, field);

  /** The words we have already sent, so a pause and a leaving of the box never send the same text twice. */
  const sorted = useRef(copy?.raw ?? "");
  const [done, setDone] = useState(false);

  const structure = useCallback(
    async (words: string) => {
      const said = words.trim();
      if (!said) return;
      sorted.current = said;
      setDone(false);
      setWorking("structuring");
      const res = await structureSectionCopy(siteId, sectionName, words);
      setWorking("");
      if (!res.ok) {
        toast.show({ message: res.error, tone: "error" });
        return;
      }
      setNote(res.data.note);
      setDone(true);
      onChange(res.data.copy);
    },
    [onChange, sectionName, siteId, toast],
  );

  // Sorting the words out is the flow's job, not a button the client has to find. The latest copy of
  // the function is kept in a ref so that a redraw does not restart the pause the client is in.
  const latest = useRef(structure);
  useEffect(() => {
    latest.current = structure;
  });

  /** A pause in the typing is a finished thought. One send per piece of text, never one per letter. */
  useEffect(() => {
    const said = spoken.trim();
    if (!canEdit || recording || working !== "" || !said || said === sorted.current) return;
    const pause = setTimeout(() => void latest.current(said), PAUSE_MS);
    return () => clearTimeout(pause);
  }, [canEdit, recording, spoken, working]);

  /** Leaving the box is a finished thought as well, and it does not wait the pause out. */
  const structureNow = () => {
    const said = spoken.trim();
    if (!canEdit || recording || working !== "" || !said || said === sorted.current) return;
    void structure(said);
  };

  async function startRecording() {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast.show({
        message: "We could not reach your microphone. Allow it in your browser, or type instead.",
        tone: "error",
      });
      return;
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream);
    recorder.current = rec;
    rec.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecording(false);
      setInterim("");
      const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
      if (!blob.size) return;
      setWorking("transcribing");
      const audio = await toBase64(blob);
      const res = await transcribeRecording(siteId, audio, blob.type);
      setWorking("");
      if (!res.ok) {
        toast.show({ message: res.error, tone: "error" });
        return;
      }
      const words = res.data.text || spoken;
      setSpoken(words);
      await structure(words);
    };
    rec.start();
    setRecording(true);

    const maker = speechMaker();
    if (maker) {
      const live = new maker();
      live.continuous = true;
      live.interimResults = true;
      live.lang = navigator.language || "en-GB";
      live.onresult = (event) => {
        let said = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1)
          said += event.results[i]?.[0]?.transcript ?? "";
        setInterim(said);
      };
      live.onerror = () => setInterim("");
      listener.current = live;
      try {
        live.start();
      } catch {
        listener.current = null;
      }
    }
    stopAt.current = setTimeout(() => stopRecording(), MAX_RECORDING_MS);
  }

  function stopRecording() {
    clearTimeout(stopAt.current ?? undefined);
    listener.current?.stop();
    listener.current = null;
    if (interim.trim()) setSpoken((before) => (before ? `${before} ${interim}` : interim).trim());
    recorder.current?.stop();
    recorder.current = null;
  }

  const busy = working !== "";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h4 className="text-[14px] font-semibold">What this part should say</h4>
        <p className="text-[13px] text-muted">
          Talk or type, whichever is quicker. Either way we sort it into the fields below as soon as you
          stop, and you can change every one of them.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <textarea
          value={recording && interim ? `${spoken} ${interim}`.trim() : spoken}
          onChange={(e) => {
            setDone(false);
            setSpoken(e.target.value);
          }}
          onBlur={structureNow}
          disabled={!canEdit || recording}
          rows={4}
          placeholder="For example: this part is the first thing people see, so say what we do and where, and ask them to book a visit."
          className={cn(INPUT, "resize-y")}
        />
        <div className="flex flex-wrap items-center gap-2">
          {imageKey.saved ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={!canEdit || busy}
              onClick={() => (recording ? stopRecording() : startRecording())}
            >
              {recording ? (
                <Square aria-hidden className="size-4" strokeWidth={1.75} />
              ) : (
                <Mic aria-hidden className="size-4" strokeWidth={1.75} />
              )}
              {recording ? "Stop and write it down" : "Say it instead"}
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" disabled>
                <Mic aria-hidden className="size-4" strokeWidth={1.75} />
                Say it instead
              </Button>
              <p className="text-[12px] text-muted">
                {imageKey.reason}{" "}
                <Link href={imageKey.href} prefetch={false} className="underline hover:text-fg">
                  Paste a key
                </Link>
                . Typing works either way.
              </p>
            </div>
          )}
          <Button
            variant="primary"
            size="sm"
            loading={working === "structuring"}
            disabled={!canEdit || busy || !spoken.trim()}
            onClick={() => structure(spoken)}
          >
            <Wand2 aria-hidden className="size-4" strokeWidth={1.75} />
            Sort this into fields
          </Button>
          {recording ? (
            <span className="text-[12px] text-muted">Listening. Say it in your own words.</span>
          ) : null}
          {working === "transcribing" ? (
            <span className="text-[12px] text-muted">Writing down what you said.</span>
          ) : null}
          {working === "structuring" ? (
            <span className="text-[12px] text-muted" aria-live="polite">
              Sorting your words into the fields below.
            </span>
          ) : done ? (
            <span className="text-[12px] text-muted" aria-live="polite">
              Sorted into the fields below.
            </span>
          ) : null}
          {canStructure ? null : (
            <span className="text-[12px] text-muted">
              The writing model is not switched on here, so your words are kept exactly as you give them.
            </span>
          )}
        </div>
      </div>

      {current.rawOnly ? (
        <div className="rounded-[8px] border border-warn/50 bg-surface-2 p-3">
          <p className="text-[13px]">
            {note ?? "We could not split these words into fields, so here they are exactly as you gave them."}
          </p>
          <textarea
            value={current.raw ?? ""}
            onChange={(e) => edit({ raw: e.target.value }, FIELD.body)}
            disabled={!canEdit}
            rows={4}
            className={cn(INPUT, "mt-2 resize-y")}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        {note && !current.rawOnly ? <p className="text-[12px] text-muted">{note}</p> : null}
        {copy && !current.rawOnly ? (
          <p className="text-[12px] text-muted">
            These were built from your own words. Change anything that is not right.
          </p>
        ) : null}

        <label className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
            The main line
            <Mark origin={marked(FIELD.headline)} />
          </span>
          <input
            value={current.headline}
            onChange={(e) => edit({ headline: e.target.value }, FIELD.headline)}
            disabled={!canEdit}
            className={INPUT}
            placeholder={asks(FIELD.headline, "The one line somebody reads first")}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
            The words underneath
            <Mark origin={marked(FIELD.body)} />
          </span>
          <textarea
            value={current.body}
            onChange={(e) => edit({ body: e.target.value }, FIELD.body)}
            disabled={!canEdit}
            rows={3}
            className={cn(INPUT, "resize-y")}
            placeholder={asks(FIELD.body, "A sentence or two that backs up the line above")}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
            How it should feel
            <Mark origin={marked(FIELD.toneWords)} />
          </span>
          <input
            value={current.toneWords.join(", ")}
            onChange={(e) =>
              edit(
                {
                  toneWords: e.target.value
                    .split(",")
                    .map((w) => w.trim())
                    .filter(Boolean)
                    .slice(0, 8),
                },
                FIELD.toneWords,
              )
            }
            disabled={!canEdit}
            className={INPUT}
            placeholder="Separate words with commas, for example warm, calm, direct"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
            Pictures you mentioned
            <Mark origin={marked(FIELD.imageRequest)} />
          </span>
          <textarea
            value={current.imageRequest ?? ""}
            onChange={(e) => edit({ imageRequest: e.target.value || null }, FIELD.imageRequest)}
            disabled={!canEdit}
            rows={2}
            className={cn(INPUT, "resize-y")}
            placeholder="Anything you said about what should be shown here"
          />
        </label>

        {current.motionRequest ? (
          <p className="rounded-[8px] border border-line bg-surface-2 p-2 text-[12px] text-muted">
            You mentioned movement: {current.motionRequest}. Pick how it moves on the tiles below.
          </p>
        ) : null}
      </div>
    </div>
  );
}
