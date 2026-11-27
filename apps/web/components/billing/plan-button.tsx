"use client";
import { useTransition } from "react";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { choosePlan, openBillingPortal } from "@/app/(app)/[org]/billing/actions";

/** Sends the owner to Stripe. With billing off it explains that nothing is charged. */
export function PlanButton({
  orgSlug,
  plan,
  label,
  variant = "secondary",
}: {
  orgSlug: string;
  /** Plan id for Checkout, or "portal" for the billing portal. */
  plan: string;
  label: string;
  variant?: ButtonVariant;
}) {
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <Button
      type="button"
      variant={variant}
      loading={pending}
      onClick={() =>
        start(async () => {
          const res = plan === "portal" ? await openBillingPortal(orgSlug) : await choosePlan(orgSlug, plan);
          if (res.ok) {
            window.location.assign(res.url);
            return;
          }
          toast.show({ message: res.error, tone: res.off ? "default" : "error" });
        })
      }
    >
      {label}
    </Button>
  );
}
