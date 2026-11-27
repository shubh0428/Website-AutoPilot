"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { createWorkspace, type OnboardState } from "./actions";

export function OnboardingForm() {
  const [state, action, pending] = useActionState<OnboardState, FormData>(createWorkspace, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="workspace" className="text-[13px] font-medium">
          Workspace name
        </label>
        <input
          id="workspace"
          name="workspace"
          required
          autoComplete="organization"
          placeholder="Studio Nord"
          className="h-11 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted"
        />
      </div>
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
          placeholder="studionord.com"
          className="h-11 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted"
        />
        <p className="text-[13px] text-muted">
          Only the address is needed to start. Keys come later, after you see what is broken.
        </p>
      </div>
      {state.error ? (
        <p role="alert" className="text-[13px] text-bad">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" loading={pending} className="h-11">
        Create workspace
      </Button>
    </form>
  );
}
