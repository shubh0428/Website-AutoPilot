import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { WizardShell } from "@/components/onboarding/wizard-shell";
import { StartForm } from "./form";
import { wizardPath } from "./_lib/steps";

export const metadata: Metadata = { title: "Set up your site" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Step 1: paste the URL. A visitor coming from the free scan (?scan=<id>) or with ?url= does not retype it. */
export default async function OnboardingStart({
  searchParams,
}: {
  searchParams: Promise<{ url?: string; scan?: string }>;
}) {
  const sp = await searchParams;
  let url = typeof sp.url === "string" ? sp.url.slice(0, 2048) : "";
  let fromScan = false;
  if (!url && typeof sp.scan === "string" && UUID.test(sp.scan)) {
    // free_scans is service role only; we read just the address the visitor scanned.
    const { data } = await supabaseAdmin().from("free_scans").select("url").eq("id", sp.scan).maybeSingle();
    if (typeof data?.url === "string") {
      url = data.url;
      fromScan = true;
    }
  }

  const sb = await supabaseServer();
  const { data: open } = await sb
    .from("sites")
    .select("id, domain, onboarding_step, orgs(slug)")
    .is("onboarding_done_at", null)
    .order("created_at", { ascending: false })
    .limit(5);
  const unfinished = (open ?? []).flatMap((s) => {
    const orgs: unknown = s.orgs;
    const slug =
      orgs && typeof orgs === "object" && "slug" in orgs && typeof orgs.slug === "string" ? orgs.slug : null;
    return slug
      ? [{ id: s.id as string, domain: s.domain as string, step: s.onboarding_step as number, slug }]
      : [];
  });

  return (
    <WizardShell current={1} reached={1} base={null}>
      {fromScan ? (
        <p className="max-w-[64ch] rounded-[10px] border border-line bg-surface p-4 text-[14px]">
          We filled in the site from your free scan. Start, and the agents run the full scan on it: up to 200
          pages and 20 key pages instead of the free scan&apos;s 25 and 5.
        </p>
      ) : null}
      <StartForm url={url} business="" />
      {unfinished.length ? (
        <section aria-labelledby="continue-h" className="flex max-w-[520px] flex-col gap-2">
          <h2 id="continue-h" className="text-[16px] font-semibold">
            Or carry on where you left off
          </h2>
          <ul className="flex flex-col gap-2">
            {unfinished.map((s) => (
              <li key={s.id}>
                <Link
                  href={wizardPath(s.slug, s.id, s.step)}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-[10px] border border-line bg-surface px-4 hover:border-line-strong"
                >
                  <span className="truncate font-mono text-[13px]">{s.domain}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted">
                    Step <span className="tabular">{s.step}</span>
                    <ArrowRight aria-hidden className="size-4" strokeWidth={1.75} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </WizardShell>
  );
}
