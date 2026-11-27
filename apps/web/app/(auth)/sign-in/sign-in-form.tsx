"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { sendMagicLink, signInWithGoogle, type SignInState } from "./actions";

export function SignInForm({ next, googleEnabled }: { next: string; googleEnabled: boolean }) {
  const [state, action, pending] = useActionState<SignInState, FormData>(sendMagicLink, { status: "idle" });

  if (state.status === "sent") {
    return (
      <div role="status" className="rounded-[10px] border border-line bg-surface p-4">
        <p className="font-medium">Check your inbox</p>
        <p className="mt-1 text-[14px] text-muted">
          We sent a sign in link to <span className="text-fg">{state.email}</span>. It works once and expires
          in an hour.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="next" value={next} />
        <label htmlFor="email" className="text-[13px] font-medium">
          Work email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email}
          placeholder="you@company.com"
          aria-invalid={state.status === "error" || undefined}
          aria-describedby={state.status === "error" ? "email-error" : undefined}
          className="h-11 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong"
        />
        {state.status === "error" ? (
          <p id="email-error" role="alert" className="text-[13px] text-bad">
            {state.message}
          </p>
        ) : null}
        <Button type="submit" variant="primary" loading={pending} className="h-11">
          Email me a sign in link
        </Button>
      </form>
      {googleEnabled ? (
        <form action={signInWithGoogle}>
          <input type="hidden" name="next" value={next} />
          <Button type="submit" variant="secondary" className="h-11 w-full">
            Continue with Google
          </Button>
        </form>
      ) : null}
    </div>
  );
}
