import type { Metadata } from "next";
import { canAdmin, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { loadIssues } from "@/components/issues/load";
import { ISSUE_STATUSES, UNRESOLVED, type IssueStatus, type IssueView } from "@/components/issues/meta";
import { applyQuery, PAGE_SIZE, parseQuery } from "@/components/issues/query";
import { IssueBoard } from "@/components/issues/issue-board";
import { updateIssueStatuses } from "./actions";

export const metadata: Metadata = { title: "Issues" };

/** Cards per kanban column; the rest are reachable through the table view and filters. */
const COLUMN_CAP = 60;

export default async function IssuesPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; siteId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ org, siteId }, sp] = await Promise.all([params, searchParams]);
  const sb = await supabaseServer();
  // RLS scopes the issue list to members, so it loads alongside the membership check.
  const [ctx, all] = await Promise.all([requireSite(org, siteId), loadIssues(sb, siteId)]);
  const query = parseQuery(sp);
  const filtered = applyQuery(all, query);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(query.page, pageCount);

  let rows: IssueView[];
  const columnTotals = Object.fromEntries(ISSUE_STATUSES.map((s) => [s, 0])) as Record<IssueStatus, number>;
  if (query.view === "kanban") {
    for (const i of filtered) columnTotals[i.status] += 1;
    const shown = Object.fromEntries(ISSUE_STATUSES.map((s) => [s, 0])) as Record<IssueStatus, number>;
    rows = filtered.filter((i) => ++shown[i.status] <= COLUMN_CAP);
  } else {
    rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  }

  const selectedId = typeof sp.issue === "string" ? sp.issue : null;
  const unresolved = all.filter((i) => UNRESOLVED.includes(i.status)).length;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[24px] leading-8 font-semibold">Issues</h1>
        <p className="text-[14px] text-muted">
          {all.length
            ? `${unresolved} of ${all.length} issues on ${ctx.site.domain} still need work. Each has an owner agent and the evidence behind it.`
            : `No issues recorded on ${ctx.site.domain} yet. The first full scan fills this board.`}
        </p>
      </div>
      <IssueBoard
        siteId={siteId}
        basePath={`/${org}/sites/${siteId}`}
        rows={rows}
        total={filtered.length}
        siteTotal={all.length}
        page={page}
        pageCount={pageCount}
        pageSize={PAGE_SIZE}
        columnTotals={columnTotals}
        columnCap={COLUMN_CAP}
        families={[...new Set(all.map((i) => i.family))].sort()}
        agents={[...new Set(all.map((i) => i.ownerName))].sort()}
        selected={selectedId ? (all.find((i) => i.id === selectedId) ?? null) : null}
        canEdit={canAdmin(ctx.role)}
        updateStatuses={updateIssueStatuses}
      />
    </div>
  );
}
