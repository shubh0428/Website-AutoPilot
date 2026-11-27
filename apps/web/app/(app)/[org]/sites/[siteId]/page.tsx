import type { Metadata } from "next";
import Link from "next/link";
import { SCORES } from "@autopilot/core";
import { requireSite } from "@/lib/auth";

export const metadata: Metadata = { title: "Home" };

export default async function SiteHome({ params }: { params: Promise<{ org: string; siteId: string }> }) {
  const { org, siteId } = await params;
  const ctx = await requireSite(org, siteId);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[24px] leading-8 font-semibold">{ctx.site.domain}</h1>
        <p className="text-[14px] text-muted">
          The 7 numbers that show whether Google and AI can find this site. Each one starts at the first full
          scan.
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {SCORES.map((s) => (
          <li key={s.key} className="rounded-[10px] border border-line bg-surface p-4">
            <p className="text-[13px] font-medium">{s.label}</p>
            <p className="tabular mt-2 text-[32px] leading-10 font-semibold text-muted">Not measured</p>
            <p className="mt-1 text-[13px] text-muted">{s.plain}</p>
          </li>
        ))}
      </ul>
      <p className="text-[14px]">
        <Link
          href={`/${org}/sites/${siteId}/agents`}
          className="font-medium text-accent underline-offset-4 hover:underline"
        >
          Open the agent floor
        </Link>{" "}
        to watch the agents work.
      </p>
    </div>
  );
}
