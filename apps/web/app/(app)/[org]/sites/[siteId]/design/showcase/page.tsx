import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Check, ExternalLink } from "lucide-react";
import { requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { BeforeAfter, type BeforeAfterPane } from "@/components/before-after";
import { designIsOn } from "@/components/design/load";
import { loadShowcase } from "@/components/design/showcase";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Before and after" };

const NOT_MEASURED = "Not measured yet";

const niceDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

function textPane(content: string): BeforeAfterPane {
  return { kind: "text", content: <p className="text-muted">{content}</p> };
}

export default async function ShowcasePage({ params }: { params: Promise<{ org: string; siteId: string }> }) {
  const { org, siteId } = await params;
  const ctx = await requireSite(org, siteId);
  const basePath = `/${org}/sites/${siteId}`;

  const back = (
    <Link
      href={`${basePath}/design`}
      prefetch={false}
      className="touch-target inline-flex h-6 items-center gap-1.5 self-start rounded-[8px] text-[13px] text-muted underline-offset-4 hover:text-fg hover:underline"
    >
      <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
      Back to design
    </Link>
  );

  if (!designIsOn(ctx.site)) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-[24px] leading-8 font-semibold">Before and after</h1>
        <p className="max-w-[68ch] text-[14px] text-muted">
          Design is not switched on for {ctx.site.domain}, so there is nothing to compare yet.
        </p>
      </div>
    );
  }

  const sb = await supabaseServer();
  const showcase = await loadShowcase(sb, siteId);

  if (!showcase) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <h1 className="text-[24px] leading-8 font-semibold">Before and after</h1>
        <p className="max-w-[68ch] text-[14px] text-muted">
          This fills in once you have picked a design. It then shows your page as it is today next to the new
          one, what the numbers did, and a link to the pull request and the preview.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        {back}
        <h1 className="text-[24px] leading-8 font-semibold">Before and after</h1>
        <p className="max-w-[68ch] text-[14px] text-muted">
          Your {showcase.pageName.toLowerCase()} page, as it is today and as it will be. Drag the slider to
          compare.
        </p>
      </div>

      <section aria-labelledby="compare" className="flex flex-col gap-4">
        <h2 id="compare" className="text-[20px] leading-7 font-semibold">
          The page itself
        </h2>
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <BeforeAfter
            label="Compare your page on a computer"
            aspect="16 / 10"
            before={
              showcase.beforeDesktopUrl
                ? {
                    kind: "image",
                    src: showcase.beforeDesktopUrl,
                    alt: `Your ${showcase.pageName.toLowerCase()} page as it is today`,
                  }
                : textPane("We have not kept a picture of this page as it is today.")
            }
            after={
              showcase.afterDesktopUrl
                ? {
                    kind: "image",
                    src: showcase.afterDesktopUrl,
                    alt: `Your ${showcase.pageName.toLowerCase()} page in the design you picked`,
                  }
                : textPane("The new picture is not ready yet.")
            }
          />
          <BeforeAfter
            label="Compare your page on a phone"
            aspect="9 / 16"
            before={textPane("We have not kept a picture of this page on a phone yet.")}
            after={
              showcase.afterMobileUrl
                ? {
                    kind: "image",
                    src: showcase.afterMobileUrl,
                    alt: `Your ${showcase.pageName.toLowerCase()} page on a phone in the design you picked`,
                  }
                : textPane("The new picture is not ready yet.")
            }
          />
        </div>
        {showcase.pageUrl ? (
          <a
            href={showcase.pageUrl}
            target="_blank"
            rel="noreferrer"
            className="touch-target inline-flex h-6 items-center gap-1.5 self-start rounded-[8px] text-[13px] underline-offset-4 hover:underline"
          >
            <ExternalLink aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
            Your live page
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </section>

      <section aria-labelledby="numbers" className="flex flex-col gap-3">
        <h2 id="numbers" className="text-[20px] leading-7 font-semibold">
          What the numbers did
        </h2>
        <div className="overflow-x-auto rounded-[10px] border border-line bg-surface p-4">
          <table className="w-full text-left text-[13px]">
            <caption className="sr-only">Measurements before and after the redesign</caption>
            <thead className="text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Measure
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Your page today
                </th>
                <th scope="col" className="py-1.5 font-medium">
                  The new design
                </th>
              </tr>
            </thead>
            <tbody className="tabular">
              {showcase.metrics.map((metric) => (
                <tr key={metric.label} className="border-b border-line last:border-0">
                  <th scope="row" className="py-1.5 pr-3 font-normal">
                    {metric.label}
                  </th>
                  <td className={cn("py-1.5 pr-3", metric.before ? "font-mono" : "text-muted")}>
                    {metric.before ?? NOT_MEASURED}
                  </td>
                  <td className={cn("py-1.5", metric.after ? "font-mono" : "text-muted")}>
                    {metric.after ?? NOT_MEASURED}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="options" className="flex flex-col gap-3">
        <h2 id="options" className="text-[20px] leading-7 font-semibold">
          What you were offered
        </h2>
        <ul className="grid gap-3 md:grid-cols-3">
          {showcase.options.map((option) => (
            <li
              key={option.id}
              className={cn(
                "flex flex-col gap-1.5 rounded-[10px] border bg-surface p-4",
                option.chosen ? "border-accent" : "border-line",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-[16px] font-semibold">{option.title}</span>
                {option.chosen ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[12px]">
                    <Check aria-hidden className="size-3.5 text-ok" strokeWidth={1.75} />
                    You picked this
                  </span>
                ) : null}
              </span>
              <span className="text-[13px] text-muted">{option.reason}</span>
              <span className="tabular text-[12px] text-muted">
                {option.designScore === null
                  ? "Design score not recorded"
                  : `Design score ${option.designScore.toFixed(1)} out of 10`}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="timeline" className="flex flex-col gap-3">
        <h2 id="timeline" className="text-[20px] leading-7 font-semibold">
          How it happened
        </h2>
        {showcase.timeline.length ? (
          <ol className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4">
            {showcase.timeline.map((step) => (
              <li key={`${step.at}-${step.text}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="tabular w-24 shrink-0 font-mono text-[12px] text-muted">
                  {niceDate(step.at)}
                </span>
                <span className="min-w-0 flex-1 text-[13px]">{step.text}</span>
                {step.href ? (
                  <a
                    href={step.href}
                    target="_blank"
                    rel="noreferrer"
                    className="touch-target inline-flex h-6 items-center gap-1.5 rounded-[8px] text-[13px] underline-offset-4 hover:underline"
                  >
                    <ExternalLink aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                    {step.linkLabel}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-[14px] text-muted">
            Nothing has been recorded for this change yet. The steps show up here as they happen.
          </p>
        )}
      </section>
    </div>
  );
}
