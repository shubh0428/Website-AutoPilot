"use client";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

/** "Email me the full report": saves the email on the scan and marks it as a lead. */
export function LeadForm({ scanId }: { scanId: string }) {
  const id = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get("email");
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/scan/${scanId}/lead`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.ok) setSaved(true);
      else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "We could not save your email. Try again.");
      }
    } catch {
      setError("We could not reach our server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  if (saved)
    return (
      <p role="status" className="text-[14px]">
        We saved your email. The full PDF report will be sent once email delivery is switched on.
      </p>
    );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <label htmlFor={`${id}-email`} className="text-[14px] font-medium">
        Work email
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder="you@company.com"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-11 min-w-0 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong sm:flex-1"
        />
        <Button type="submit" variant="secondary" loading={pending} className="h-11">
          Email me the full report
        </Button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[14px] text-bad">
          {error}
        </p>
      ) : null}
    </form>
  );
}
