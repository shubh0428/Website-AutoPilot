"use client";
import { useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { OctagonX, Power } from "lucide-react";
import { setKillSwitch } from "@/app/(app)/[org]/sites/[siteId]/actions";
import { Button } from "./ui/button";
import { useToast } from "./toast";

// The confirm dialog (and its dialog library) loads on first press: it is not needed to paint the top bar.
const KillSwitchDialog = dynamic(() => import("./kill-switch-dialog"), { ssr: false });

/** Red outline button that stops every agent. The dialog asks for the site domain before it acts. */
export function KillSwitch({ siteId, domain }: { siteId: string; domain: string }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return (
    <>
      <Button
        variant="danger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setLoaded(true);
          setOpen(true);
        }}
      >
        <OctagonX aria-hidden className="size-4" strokeWidth={1.75} />
        Kill switch
      </Button>
      {loaded ? (
        <KillSwitchDialog open={open} onOpenChange={setOpen} siteId={siteId} domain={domain} />
      ) : null}
    </>
  );
}

/** Shown under the top bar while the kill switch is on. */
export function KillSwitchBanner({
  siteId,
  domain,
  canAdmin,
}: {
  siteId: string;
  domain: string;
  canAdmin: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const toast = useToast();

  const resume = () =>
    startTransition(async () => {
      const r = await setKillSwitch(siteId, false);
      if (!r.ok) {
        toast.show({ tone: "error", message: r.error ?? "The agents could not be restarted." });
        return;
      }
      toast.show({ message: `Agents are back on for ${domain}.` });
      router.refresh();
    });

  return (
    <div role="status" className="border-b border-bad/40 bg-bad/10">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 md:px-6">
        <OctagonX aria-hidden className="size-4 shrink-0 text-bad" strokeWidth={1.75} />
        <p className="min-w-0 flex-1 text-[13px] leading-5">
          <span className="font-semibold">The kill switch is on.</span> Every agent on {domain} is stopped and
          no change will go live.
          {canAdmin ? null : " An owner or admin can turn the agents back on."}
        </p>
        {canAdmin ? (
          <Button variant="secondary" size="md" onClick={resume} loading={pending} className="shrink-0">
            {pending ? null : <Power aria-hidden className="size-4" strokeWidth={1.75} />}
            Turn agents back on
          </Button>
        ) : null}
      </div>
    </div>
  );
}
