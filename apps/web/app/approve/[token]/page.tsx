import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { isAgentName, type Tier } from "@autopilot/core";
import { whiteLabelFor } from "@/lib/billing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { WHITE_LABEL_DEFAULT, whiteLabelStyle } from "@/lib/white-label";
import { TierChip } from "@/components/approvals/tier-chip";
import { DecisionForm } from "./decision-form";
import { tokenHash } from "./token";

export const dynamic = "force-dynamic";

// The token is in the URL: never index it and never send it on as a referrer.
export const metadata: Metadata = {
  title: "Approve a change",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

interface LinkRow {
  org_id: string;
  used_at: string | null;
  expires_at: string;
  sites: { name: string; domain: string } | null;
  approvals: {
    status: "pending" | "approved" | "rejected" | "expired";
    decided_at: string | null;
    fixes: {
      title_plain: string;
      why_plain: string;
      tier: Tier;
      agent: string;
      preview_url: string | null;
    } | null;
  } | null;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/**
 * Public one click approval page (spec section 16: "a one click yes or no"). Reading never changes
 * anything, so link previews and mail scanners cannot decide by opening the link.
 */
export default async function ApprovePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const hash = tokenHash(token);
  const db = supabaseAdmin();
  const { data } = hash
    ? await db
        .from("approval_links")
        .select(
          "org_id, used_at, expires_at, sites(name, domain), approvals(status, decided_at, fixes(title_plain, why_plain, tier, agent, preview_url))",
        )
        .eq("token_sha256", hash)
        .maybeSingle()
    : { data: null };
  const link = data as LinkRow | null;
  const brand = link ? await whiteLabelFor(link.org_id, db) : WHITE_LABEL_DEFAULT;
  const approval = link?.approvals ?? null;
  const fix = approval?.fixes ?? null;
  const preview = fix?.preview_url && /^https?:\/\//i.test(fix.preview_url) ? fix.preview_url : null;

  let notice: { title: string; body: string } | null = null;
  if (!link || !approval || !fix)
    notice = {
      title: "This link does not work",
      body: "It may be incomplete: some email apps cut long links. Open the approval queue in your dashboard instead.",
    };
  else if (approval.status !== "pending")
    notice = {
      title: "This change was already decided",
      body: `It was ${approval.status === "expired" ? "closed without a decision" : approval.status}${
        approval.decided_at ? ` on ${fmtDate(approval.decided_at)}` : ""
      }. Nothing else to do here.`,
    };
  else if (link.used_at)
    notice = {
      title: "This link was already used",
      body: "Each approval link works once. Open your dashboard to see the change.",
    };
  else if (Date.parse(link.expires_at) < Date.now())
    notice = {
      title: "This link has expired",
      body: "Approval links work for 7 days. The change is still waiting in the approval queue on your dashboard.",
    };

  return (
    <div className="flex min-h-dvh flex-col" style={whiteLabelStyle(brand)}>
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-[720px] items-center gap-3 px-5">
          {brand.logoUrl ? (
            <img src={brand.logoUrl} alt="" className="h-7 w-auto max-w-[120px] object-contain" />
          ) : null}
          <span className="truncate text-[14px] font-semibold">{brand.name}</span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[720px] flex-1 px-5 py-10 md:py-14">
        {notice || !fix || !link ? (
          <section className="flex flex-col gap-3">
            <h1 className="text-[24px] leading-8 font-semibold">{notice?.title}</h1>
            <p className="text-[14px] text-muted">{notice?.body}</p>
            <Link
              href="/app"
              className="touch-target mt-2 inline-flex h-9 w-fit items-center rounded-[8px] border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-line-strong"
            >
              Open your dashboard
            </Link>
          </section>
        ) : (
          <article aria-labelledby="change-title" className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <p className="text-[14px] text-muted">
                {isAgentName(fix.agent) ? `${fix.agent} proposes a change` : "A change is waiting"} on{" "}
                <span className="text-fg">{link.sites?.domain ?? "your site"}</span>
              </p>
              <h1 id="change-title" className="text-[24px] leading-8 font-semibold text-balance">
                {fix.title_plain || "Untitled change"}
              </h1>
              <div className="flex flex-wrap items-center gap-2">
                <TierChip tier={fix.tier} />
                <span className="tabular text-[13px] text-muted">
                  Link works until {fmtDate(link.expires_at)}
                </span>
              </div>
            </div>

            <section
              aria-labelledby="why"
              className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-4"
            >
              <h2 id="why" className="text-[14px] font-semibold">
                Why
              </h2>
              <p className="text-[14px] text-pretty">{fix.why_plain || "No reason was given."}</p>
              {preview ? (
                <a
                  href={preview}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="touch-target mt-1 inline-flex h-9 w-fit items-center gap-1.5 rounded-[8px] px-2 -ml-2 text-[14px] font-medium underline underline-offset-4 hover:bg-surface-2"
                >
                  See the preview
                  <ExternalLink aria-hidden className="size-4" strokeWidth={1.75} />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <p className="text-[13px] text-muted">There is no preview for this change.</p>
              )}
            </section>

            <section aria-label="Your decision" className="rounded-[10px] border border-line bg-surface p-4">
              <DecisionForm token={token} />
            </section>
          </article>
        )}
      </main>
    </div>
  );
}
