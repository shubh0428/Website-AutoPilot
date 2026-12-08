import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { canAdmin, canApprove, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { BrandKit } from "@/components/design/brand-kit";
import { DesignBrief } from "@/components/design/brief";
import { designIsOn, loadDesignTab, loadImageKey } from "@/components/design/load";
import { ImageKey } from "@/components/design/image-key";
import { PageDesign } from "@/components/design/page-design";

export const metadata: Metadata = { title: "Design" };

export default async function DesignPage({ params }: { params: Promise<{ org: string; siteId: string }> }) {
  const { org, siteId } = await params;
  const ctx = await requireSite(org, siteId);

  // The tab is switched on per site. A member who gets here with it off is told so, not shown an error.
  if (!designIsOn(ctx.site)) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-[24px] leading-8 font-semibold">Design</h1>
        <p className="max-w-[68ch] text-[14px] text-muted">
          Design is not switched on for {ctx.site.domain}. It is the part of Autopilot that redesigns your
          pages: it reads your brand, shows you three versions of each page, and opens a pull request once you
          pick one. Ask us to switch it on and it appears here.
        </p>
      </div>
    );
  }

  const sb = await supabaseServer();
  const [{ kit, logoUrls, pages }, imageKey] = await Promise.all([
    loadDesignTab(sb, siteId),
    loadImageKey(sb, siteId),
  ]);
  const basePath = `/${org}/sites/${siteId}`;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-2">
          <h1 className="text-[24px] leading-8 font-semibold">Design</h1>
          <p className="max-w-[68ch] text-[14px] text-muted">
            A redesign of the site you already have. You see every version before anything changes, and
            nothing goes live until you approve it.
          </p>
        </div>
        <Link
          href={`${basePath}/design/showcase`}
          prefetch={false}
          className="touch-target inline-flex h-9 items-center gap-2 rounded-[8px] border border-line bg-surface-2 px-3.5 text-[13px] font-medium hover:border-line-strong"
        >
          Before and after
          <ArrowRight aria-hidden className="size-4" strokeWidth={1.75} />
        </Link>
      </div>

      <DesignBrief siteId={siteId} canStart={canApprove(ctx.role)} />

      <BrandKit siteId={siteId} kit={kit} logoUrls={logoUrls} canEdit={canAdmin(ctx.role)} />

      <ImageKey org={org} siteId={siteId} state={imageKey} canEdit={canAdmin(ctx.role)} />

      {pages.length ? (
        <div className="flex flex-col gap-10">
          {pages.map((page) => (
            <PageDesign
              key={page.pageType}
              siteId={siteId}
              basePath={`/${org}/sites/${siteId}`}
              page={page}
              canDecide={canAdmin(ctx.role)}
            />
          ))}
        </div>
      ) : (
        <section aria-labelledby="no-designs" className="rounded-[10px] border border-line bg-surface p-4">
          <h2 id="no-designs" className="text-[16px] font-semibold">
            No designs to look at yet
          </h2>
          <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
            {kit && !kit.approved
              ? "Your brand kit is drafted. Approve it above and the design team starts on your pages."
              : "Send the brief above and the design team gets to work. Each page comes back as three versions you can look at side by side."}
          </p>
        </section>
      )}
    </div>
  );
}
