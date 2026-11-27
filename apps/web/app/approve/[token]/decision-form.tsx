"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { CircleCheck, CircleX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { decideByLink } from "./actions";

type Decision = "approved" | "rejected";

export function DecisionForm({ token }: { token: string }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<Decision | null>(null);
  const [done, setDone] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const doneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  const decide = (d: Decision) => {
    setBusy(d);
    setError(null);
    start(async () => {
      const res = await decideByLink(token, d, reason);
      setBusy(null);
      if (res.ok) setDone(res.decision);
      else setError(res.error);
    });
  };

  if (done)
    return (
      <div ref={doneRef} tabIndex={-1} role="status" className="flex flex-col gap-3 outline-none">
        <p className="flex items-center gap-2 text-[16px] font-semibold">
          {done === "approved" ? (
            <CircleCheck aria-hidden className="size-5 text-ok" strokeWidth={1.75} />
          ) : (
            <CircleX aria-hidden className="size-5 text-muted" strokeWidth={1.75} />
          )}
          {done === "approved" ? "Approved" : "Rejected"}
        </p>
        <p className="text-[14px] text-muted">
          {done === "approved"
            ? "Courier will publish the change now. You can follow it in the change log on your dashboard."
            : "Nothing goes live. The agents remember this so they stop proposing changes like it."}
        </p>
        <Link
          href="/app"
          className="touch-target inline-flex h-9 w-fit items-center rounded-[8px] border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-line-strong"
        >
          Open your dashboard
        </Link>
      </div>
    );

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="approve-reason" className="text-[13px] font-medium">
          Note for the agents <span className="font-normal text-muted">(optional)</span>
        </label>
        <textarea
          id="approve-reason"
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-describedby="approve-reason-hint"
          className="w-full rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] placeholder:text-muted focus:border-line-strong md:text-[14px]"
        />
        <p id="approve-reason-hint" className="text-[13px] text-muted">
          If you reject, say why. The agents learn from it.
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-[14px] text-bad">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="primary"
          loading={busy === "approved"}
          disabled={busy !== null}
          onClick={() => decide("approved")}
        >
          Approve change
        </Button>
        <Button
          type="button"
          variant="secondary"
          loading={busy === "rejected"}
          disabled={busy !== null}
          onClick={() => decide("rejected")}
        >
          Reject
        </Button>
      </div>
    </form>
  );
}
