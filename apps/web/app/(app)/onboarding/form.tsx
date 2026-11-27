"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { startWithUrl, type StartState } from "./actions";

const INPUT =
  "h-11 w-full rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong";

export function StartForm({ url, business }: { url: string; business: string }) {
  const [state, action, pending] = useActionState<StartState, FormData>(startWithUrl, { url, business });
  return (
    <form action={action} className="flex max-w-[520px] flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="url" className="text-[13px] font-medium">
          Website address
        </label>
        <input
          id="url"
          name="url"
          required
          inputMode="url"
          autoComplete="url"
          defaultValue={state.url}
          placeholder="studionord.com"
          aria-describedby="url-help"
          className={INPUT}
        />
        <p id="url-help" className="text-[13px] text-muted">
          The only thing we need. Keys come later, after you have seen what is broken.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="business" className="text-[13px] font-medium">
          Business name <span className="font-normal text-muted">(optional)</span>
        </label>
        <input
          id="business"
          name="business"
          autoComplete="organization"
          defaultValue={state.business}
          placeholder="Studio Nord"
          className={INPUT}
        />
      </div>
      {state.error ? (
        <p role="alert" className="text-[13px] text-bad">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" loading={pending} className="h-11 self-start">
        Start the free scan
      </Button>
    </form>
  );
}
