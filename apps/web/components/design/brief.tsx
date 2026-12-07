"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { draftBriefFollowUp, startDesignBrief } from "@/app/(app)/[org]/sites/[siteId]/design/actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";

/** One question at a time, in the order a designer would ask them. */
const QUESTIONS = [
  "In one sentence, what is wrong with your site today?",
  "What kind of business is this, and who buys from you?",
  "What should a new design get people to do: call, enquire, book or buy?",
  "Which pages should we start with?",
  "Are there sites you like? Paste a link and say what you like about it.",
  "Is there anything you do not want to see?",
  "How much movement are you comfortable with: still, gentle or lively?",
] as const;

/**
 * The design brief. The answers go to the design team as the job they work from: Muse reads your
 * brand first, then the pages are designed.
 */
export function DesignBrief({ siteId, canStart }: { siteId: string; canStart: boolean }) {
  const [asked, setAsked] = useState<string[]>([QUESTIONS[0]]);
  const [scriptIndex, setScriptIndex] = useState(1);
  const [answers, setAnswers] = useState<{ question: string; answer: string }[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const toast = useToast();
  const router = useRouter();

  const current = asked[answers.length] ?? null;

  async function answer(text: string) {
    if (!current) return;
    const next = [...answers, { question: current, answer: text }];
    setAnswers(next);
    setDraft("");
    setBusy(true);
    // Another agent wires this to the brief model, so it can ask a follow up in the client's words.
    const { question } = await draftBriefFollowUp(siteId, next);
    setBusy(false);
    if (question) {
      setAsked((prev) => [...prev, question]);
      return;
    }
    if (scriptIndex < QUESTIONS.length) {
      setAsked((prev) => [...prev, QUESTIONS[scriptIndex]!]);
      setScriptIndex((i) => i + 1);
    }
  }

  async function send() {
    setBusy(true);
    const res = await startDesignBrief(siteId, answers);
    setBusy(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setSent(true);
    toast.show({ message: "Your brief is with the design team." });
    router.refresh();
  }

  if (sent) {
    return (
      <section aria-labelledby="brief-title" className="rounded-[10px] border border-line bg-surface p-4">
        <h2 id="brief-title" className="flex items-center gap-2 text-[16px] font-semibold">
          <Check aria-hidden className="size-4 text-ok" strokeWidth={1.75} />
          Your brief is with the design team
        </h2>
        <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
          Muse reads your brand first and drafts your brand kit below. Once you have approved it, you get
          three versions of each page to look at. You will get a message when they are ready.
        </p>
        <div className="mt-3">
          <Button
            variant="ghost"
            onClick={() => {
              setSent(false);
              setAnswers([]);
              setAsked([QUESTIONS[0]]);
              setScriptIndex(1);
            }}
          >
            Write another brief
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="brief-title" className="rounded-[10px] border border-line bg-surface p-4">
      <h2 id="brief-title" className="text-[16px] font-semibold">
        Tell us what you want
      </h2>
      <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
        One question at a time. Plain sentences are enough, and you can skip anything you are not sure about.
      </p>

      {answers.length ? (
        <ol className="mt-4 flex flex-col gap-3">
          {answers.map((a) => (
            <li key={a.question} className="flex flex-col gap-0.5 border-l-2 border-line pl-3">
              <span className="text-[13px] text-muted">{a.question}</span>
              <span className="text-[14px]">{a.answer || "Skipped"}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {current ? (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void answer(draft.trim());
          }}
        >
          <label className="flex flex-col gap-1.5 text-[14px] font-medium">
            {current}
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
              maxLength={1000}
              disabled={!canStart}
              className="rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] font-normal placeholder:text-muted focus:border-line-strong md:text-[14px]"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" loading={busy} disabled={!canStart || !draft.trim()}>
              Next question
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!canStart || busy}
              onClick={() => void answer("")}
            >
              Skip this one
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="primary" loading={busy} disabled={!canStart} onClick={send}>
            Send my brief
          </Button>
          <p className="text-[13px] text-muted">
            {canStart
              ? "Nothing is built on your site. You see every design before anything changes."
              : "Only owners, admins and approvers can send a brief."}
          </p>
        </div>
      )}
    </section>
  );
}
