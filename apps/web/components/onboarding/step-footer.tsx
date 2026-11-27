"use client";
import Link from "next/link";
import { useTransition } from "react";
import { ArrowLeft } from "lucide-react";
import { advance } from "@/app/(app)/onboarding/[org]/[siteId]/actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";

/** Back and Continue. Continue saves the next step; nothing on a step is ever required to move on. */
export function StepFooter({
  org,
  siteId,
  step,
  backHref,
  label = "Continue",
  note,
  canEdit,
}: {
  org: string;
  siteId: string;
  step: number;
  backHref: string | null;
  label?: string;
  note?: string;
  canEdit: boolean;
}) {
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
      {backHref ? (
        <Link
          href={backHref}
          className="touch-target inline-flex h-9 items-center gap-1.5 self-start rounded-[8px] px-2 text-[14px] text-muted hover:text-fg"
        >
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
          Back
        </Link>
      ) : (
        <span />
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {note ? <p className="text-[13px] text-muted">{note}</p> : null}
        <Button
          variant="primary"
          loading={pending}
          disabled={!canEdit}
          className="h-11 sm:h-9"
          onClick={() =>
            start(async () => {
              const res = await advance(org, siteId, step);
              if (res && !res.ok) toast.show({ message: res.error, tone: "error" });
            })
          }
        >
          {label}
        </Button>
      </div>
    </div>
  );
}
