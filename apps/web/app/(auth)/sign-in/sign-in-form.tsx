"use client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { sendMagicLink, signInWithGoogle, signInWithPassword, type SignInState } from "./actions";

const inputClass =
  "h-11 w-full rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong";

/**
 * Two ways in. A password works every time, on any laptop, as often as needed. An emailed link is kinder
 * for a first visit but it is single use, expires in an hour, only opens in the browser that asked for
 * it, and the mail service allows very few an hour, so it is offered second rather than first.
 */
export function SignInForm({ next, googleEnabled }: { next: string; googleEnabled: boolean }) {
  const [mode, setMode] = useState<"password" | "link">("password");
  const [pwState, pwAction, pwPending] = useActionState<SignInState, FormData>(signInWithPassword, {
    status: "idle",
  });
  const [linkState, linkAction, linkPending] = useActionState<SignInState, FormData>(sendMagicLink, {
    status: "idle",
  });

  if (linkState.status === "sent") {
    return (
      <div role="status" className="rounded-[10px] border border-line bg-surface p-4">
        <p className="font-medium">Check your inbox</p>
        <p className="mt-1 text-[14px] text-muted">
          We sent a sign in link to <span className="text-fg">{linkState.email}</span>. It works once and
          expires in an hour, and it only opens in this browser.
        </p>
      </div>
    );
  }

  const state = mode === "password" ? pwState : linkState;

  return (
    <div className="flex flex-col gap-4">
      {mode === "password" ? (
        <form action={pwAction} className="flex flex-col gap-3">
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
            className={inputClass}
          />
          <label htmlFor="password" className="text-[13px] font-medium">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            aria-invalid={state.status === "error" || undefined}
            aria-describedby={state.status === "error" ? "sign-in-error" : undefined}
            className={inputClass}
          />
          {state.status === "error" ? (
            <p id="sign-in-error" role="alert" className="text-[13px] text-bad">
              {state.message}
            </p>
          ) : null}
          <Button type="submit" variant="primary" loading={pwPending} className="h-11">
            Sign in
          </Button>
        </form>
      ) : (
        <form action={linkAction} className="flex flex-col gap-3">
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
            aria-describedby={state.status === "error" ? "sign-in-error" : undefined}
            className={inputClass}
          />
          {state.status === "error" ? (
            <p id="sign-in-error" role="alert" className="text-[13px] text-bad">
              {state.message}
            </p>
          ) : null}
          <Button type="submit" variant="primary" loading={linkPending} className="h-11">
            Email me a sign in link
          </Button>
          <p className="text-[13px] text-muted">
            The link works once, expires in an hour, and only opens in this browser.
          </p>
        </form>
      )}

      <button
        type="button"
        onClick={() => setMode(mode === "password" ? "link" : "password")}
        className="touch-target self-start text-[13px] font-medium text-accent hover:underline"
      >
        {mode === "password" ? "Email me a sign in link instead" : "Use a password instead"}
      </button>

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
