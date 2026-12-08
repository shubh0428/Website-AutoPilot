import { Suspense, cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { PageStructure } from "@autopilot/core";
import { canAdmin, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { BrandKit } from "@/components/design/brand-kit";
import { designIsOn, loadDesignTab, loadImageKey } from "@/components/design/load";
import { ImageKey } from "@/components/design/image-key";
import { PageDesign } from "@/components/design/page-design";
import {
  Arrived,
  PanelSkeleton,
  SkeletonBlock,
  SkeletonRegion,
  TabStripSkeleton,
} from "@/components/design/skeleton";
import { loadSiteStructure, pathOf } from "@/components/design/structure";
import { BriefSlot, DesignTabs, PAGE_PARAM, ScanSiteCard } from "@/components/design/tabs";
import { BriefFlow } from "@/components/design/brief-flow";

export const metadata: Metadata = { title: "Design" };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function DesignPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; siteId: string }>;
  searchParams: Promise<SearchParams>;
}) {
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

  const query = await searchParams;
  const wanted = query[PAGE_PARAM];
  const selectedPath = typeof wanted === "string" ? wanted : null;
  const basePath = `/${org}/sites/${siteId}`;

  // The shell is drawn from what the page already knows, so it is on screen before any query runs.
  // Each part below fills in on its own, over a skeleton that takes the same room.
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

      {/* The old single question chat is gone. Each page now has its own brief in its own tab, so
          leaving a second one here put two different briefs on the same screen. */}
      <Suspense fallback={<BrandSkeleton />}>
        <BrandAndKey org={org} siteId={siteId} canEdit={canAdmin(ctx.role)} />
      </Suspense>

      <Suspense fallback={<TabsSkeleton />}>
        <Pages org={org} siteId={siteId} selectedPath={selectedPath} canDecide={canAdmin(ctx.role)} />
      </Suspense>
    </div>
  );
}

/**
 * The design rows are wanted in two places on this screen, so the load is shared: React keeps one
 * result per request and the second caller gets it without a second round of queries.
 */
const designTab = cache(async (siteId: string) => loadDesignTab(await supabaseServer(), siteId));

/** The brand kit and the image generation key, which belong to the whole site rather than a page. */
async function BrandAndKey({ org, siteId, canEdit }: { org: string; siteId: string; canEdit: boolean }) {
  const sb = await supabaseServer();
  const [{ kit, logoUrls }, imageKey] = await Promise.all([designTab(siteId), loadImageKey(sb, siteId)]);
  return (
    <Arrived className="flex flex-col gap-8">
      <BrandKit siteId={siteId} kit={kit} logoUrls={logoUrls} canEdit={canEdit} />
      <ImageKey org={org} siteId={siteId} state={imageKey} canEdit={canEdit} />
    </Arrived>
  );
}

/** One tab per page the crawler found, and the panel for whichever one is open. */
async function Pages({
  org,
  siteId,
  selectedPath,
  canDecide,
}: {
  org: string;
  siteId: string;
  selectedPath: string | null;
  canDecide: boolean;
}) {
  const sb = await supabaseServer();
  const { pages, tabs } = await loadSiteStructure(sb, siteId);

  if (!pages.length) return <ScanSiteCard siteId={siteId} canScan={canDecide} />;

  const selected = pages.find((p) => p.path === selectedPath) ?? pages[0]!;
  const { pages: designed } = await designTab(siteId);

  // The panel belongs to the open tab and nothing else. A set of designs is shown here when it was
  // built for this page's address, or when this is the only page of its kind on the site. Two pages
  // of the same kind never show each other's designs.
  const onlyPageOfItsType =
    Boolean(selected.pageType) && pages.filter((p) => p.pageType === selected.pageType).length === 1;
  const design =
    designed.find((d) => pathOf(d.pageUrl) === selected.path) ??
    (onlyPageOfItsType ? designed.find((d) => d.pageType === selected.pageType) : undefined);

  return (
    <Arrived>
      <DesignTabs tabs={tabs} selectedPath={selected.path}>
        <BriefSlot siteId={siteId} page={selected}>
          <WhatIsOnThisPage page={selected} />
          {/* The brief for this page: pick a style, then one band at a time. */}
          <BriefFlow siteId={siteId} page={selected} canEdit={canDecide} />
          {design ? (
            <PageDesign
              siteId={siteId}
              basePath={`/${org}/sites/${siteId}`}
              page={design}
              canDecide={canDecide}
            />
          ) : null}
        </BriefSlot>
      </DesignTabs>
    </Arrived>
  );
}

/**
 * What the crawler found on the open page, in the order it runs down the screen. Every name here
 * comes from the page itself, so this reads differently on every site.
 */
function WhatIsOnThisPage({ page }: { page: PageStructure }) {
  return (
    <section aria-labelledby="page-now" className="rounded-[10px] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="page-now" className="text-[16px] font-semibold">
          What is on this page now
        </h2>
        <a
          href={page.url}
          target="_blank"
          rel="noreferrer noopener"
          className="text-[13px] text-muted underline underline-offset-2 hover:text-fg"
        >
          Open the live page
        </a>
      </div>
      {page.sections.length ? (
        <ol className="mt-3 flex flex-col gap-2">
          {page.sections.map((section, i) => (
            <li key={section.key} className="flex flex-wrap items-baseline gap-2 text-[14px]">
              <span className="tabular w-6 shrink-0 text-[13px] text-muted">{i + 1}</span>
              <span className="font-medium">{section.name}</span>
              <span className="text-[13px] text-muted">
                {section.images.length
                  ? `${section.images.length} picture${section.images.length === 1 ? "" : "s"}`
                  : "No pictures"}
                {section.hasMotion ? ", moves already" : ""}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
          We have the page but not yet a list of what it is made of. Run the scan again to fill it in.
        </p>
      )}
    </section>
  );
}

function BrandSkeleton() {
  return (
    <SkeletonRegion label="Loading your brand kit">
      <SkeletonBlock className="h-40 w-full rounded-[10px]" />
      <SkeletonBlock className="h-24 w-full rounded-[10px]" />
    </SkeletonRegion>
  );
}

function TabsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <TabStripSkeleton />
      <PanelSkeleton />
    </div>
  );
}
