"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { rollBackChange } from "../../actions";

/** One click rollback of a live change, with a confirmation (DESIGN.md: destructive actions confirm). */
export function RollBack({ siteId, fixId, title }: { siteId: string; fixId: string; title: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const confirm = () =>
    startTransition(async () => {
      const r = await rollBackChange(siteId, fixId);
      if (!r.ok) {
        toast.show({ tone: "error", message: r.error ?? "The rollback could not be started." });
        return;
      }
      setOpen(false);
      toast.show({
        message: "Sentinel is rolling this change back. Follow it on this page or the Agent Floor.",
      });
      router.refresh();
    });

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <RotateCcw aria-hidden className="size-4" />
        Roll back...
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Roll back this change?"
        body={`Sentinel puts the previous version of the site back live and opens a revert pull request, so "${title}" is undone everywhere. The problem it fixed reopens.`}
        confirmLabel="Roll back"
        loading={pending}
        onConfirm={confirm}
      />
    </>
  );
}
