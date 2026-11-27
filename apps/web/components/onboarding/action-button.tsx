"use client";
import { useTransition } from "react";
import {
  readFacts,
  rerunScan,
  runOraclePanel,
  startFixing,
  turnAutopilotOn,
  type ActionResult,
} from "@/app/(app)/onboarding/[org]/[siteId]/actions";
import { useToast } from "@/components/toast";
import { Button, type ButtonVariant } from "@/components/ui/button";

export type WizardActionName =
  "rerunScan" | "runOraclePanel" | "startFixing" | "turnAutopilotOn" | "readFacts";

const ACTIONS: Record<WizardActionName, (org: string, siteId: string) => Promise<ActionResult>> = {
  rerunScan,
  runOraclePanel,
  startFixing,
  turnAutopilotOn,
  readFacts,
};

/** One click wizard action with a loading label and a toast for the outcome. */
export function ActionButton({
  action,
  org,
  siteId,
  label,
  variant = "secondary",
  disabled,
  className,
}: {
  action: WizardActionName;
  org: string;
  siteId: string;
  label: string;
  variant?: ButtonVariant;
  disabled?: boolean;
  className?: string;
}) {
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <Button
      variant={variant}
      loading={pending}
      disabled={disabled}
      className={className}
      onClick={() =>
        start(async () => {
          const res = await ACTIONS[action](org, siteId);
          toast.show(res.ok ? { message: res.message ?? "Done." } : { message: res.error, tone: "error" });
        })
      }
    >
      {label}
    </Button>
  );
}
