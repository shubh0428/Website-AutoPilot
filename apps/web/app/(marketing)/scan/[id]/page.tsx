import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import type { FreeScanResult } from "@autopilot/core";
import { ScanLive } from "@/components/scan/scan-live";
import { ScanResult } from "@/components/scan/scan-result";
import { domainOf } from "@/lib/format";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Free scan", robots: { index: false, follow: false } };

interface ScanRow {
  id: string;
  url: string;
  status: "queued" | "running" | "succeeded" | "failed";
  result: FreeScanResult | null;
  created_at: string;
}

function durationText(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const sec = `${s} second${s === 1 ? "" : "s"}`;
  return m ? `${m} minute${m === 1 ? "" : "s"}${s ? ` ${sec}` : ""}` : sec;
}

export default async function ScanResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  // Never select ip_hash or email: this page is public to anyone holding the scan id.
  const { data } = await supabaseAdmin()
    .from("free_scans")
    .select("id, url, status, result, created_at")
    .eq("id", id)
    .maybeSingle<ScanRow>();
  if (!data) notFound();

  const domain = domainOf(data.url) || data.url;
  const result = data.status === "succeeded" ? data.result : null;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-[32px] leading-[1.15] font-semibold">
          {result || data.status === "failed" ? `Scan of ${domain}` : `Scanning ${domain}`}
        </h1>
        <p className="font-mono text-[13px] break-all text-muted">{data.url}</p>
        {result ? (
          <p className="text-[14px] text-muted">
            Scout, Lens, Oracle and Doctor read <span className="tabular">{result.pagesScanned}</span> pages
            in {durationText(result.durationMs)}.
          </p>
        ) : null}
      </div>
      {result ? (
        <ScanResult scanId={data.id} result={result} />
      ) : data.status === "failed" || data.status === "succeeded" ? (
        <div
          role="status"
          className="flex max-w-[640px] flex-col gap-3 rounded-[10px] border border-line bg-surface p-5"
        >
          <h2 className="text-[20px] leading-7 font-semibold">The scan stopped before it finished</h2>
          <p className="text-[14px] text-muted">
            This happens when a site blocks automated visits, answers too slowly, or is down. Nothing was
            changed on your site.
          </p>
          <Link
            href="/scan"
            data-variant="secondary"
            className="touch-target inline-flex h-11 w-fit items-center rounded-[8px] border border-line bg-surface-2 px-4 text-[14px] font-medium hover:border-line-strong"
          >
            Try another scan
          </Link>
        </div>
      ) : (
        <ScanLive id={data.id} status={data.status} createdAt={data.created_at} />
      )}
    </div>
  );
}
