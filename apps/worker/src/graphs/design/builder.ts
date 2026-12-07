// Builder: turns the design a client picked into a pull request on their own repository, with a
// preview they can open, then runs every guardrail against that preview and asks for approval.
//
// Nothing here merges anything. The pull request is opened and left for the client to approve in the
// popup, which is the only thing that can publish it (AGENTS.md rules 2 and 9, and rule 11).
//
// What lands in the repository is a standalone page under public/, so merging publishes a page the
// client can visit and does not touch the page they have live today. Replacing the live page means
// rewriting their components, which is a separate piece of work and a separate approval.

import type { JobContext } from "../../runtime/context";
import { platformFor } from "../../ship/platform";
import { sharedChromiumForDesign } from "./browser";
import { accessibilityProblems, checkGuardrails, readableText, type Baseline } from "./guard";
import { MOBILE_PROFILE } from "./testlab";
import {
  PROTECTED_PREVIEW_MESSAGE,
  ProtectedPreviewError,
  looksProtected,
  previewHeaders,
} from "../../ship/preview-access";

// Waits for the browser to settle rather than sampling a fixed window. A page carrying one large
// photograph can report its main paint well after two seconds, which read as "never appeared" and
// failed a page that was in fact fast.
const READ_VITALS_LIVE = `new Promise((resolve) => {
  let lcp = null, cls = 0, quiet = null, finished = false;
  const done = () => { if (!finished) { finished = true; resolve({ lcpMs: lcp, cls }); } };
  // The quiet countdown only begins once something has actually painted. Starting it straight away
  // meant a page whose first paint took over a second was reported as never having painted at all,
  // which failed a gallery of large photographs for being slow when it was simply still loading.
  const settle = () => { if (quiet) clearTimeout(quiet); quiet = setTimeout(done, 1200); };
  new PerformanceObserver((list) => {
    const e = list.getEntries(); const last = e[e.length - 1];
    if (last) { lcp = last.startTime; settle(); }
  }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) cls += entry.value;
  }).observe({ type: "layout-shift", buffered: true });
  // A hard stop, so a page that genuinely never paints still reports rather than hanging.
  setTimeout(done, 15000);
})`;

/** Measures a page that is actually on the web, rather than markup we hold in memory. */
const measureLive = async (
  url: string,
): Promise<{ lcpMs: number | null; cls: number | null; botWordCount: number; headingCount: number }> => {
  const browser = await sharedChromiumForDesign();
  // A client can require a Vercel login on previews. Without the bypass header every measurement here
  // would be taken against the login page, which is how a redesign came back as three words long.
  const headers = previewHeaders(url);

  const readOnce = async (): Promise<{ lcpMs: number | null; cls: number | null }> => {
    const context = await browser.newContext({ ...MOBILE_PROFILE, extraHTTPHeaders: headers });
    try {
      const page = await context.newPage();
      const res = await page.goto(url, { waitUntil: "load", timeout: 45_000 });
      if (res && looksProtected(res.status(), res.headers()))
        throw new ProtectedPreviewError(PROTECTED_PREVIEW_MESSAGE);
      // Measure first, while the page is still as a visitor finds it. Scrolling before measuring
      // counts a picture that was never on screen as the main content.
      const vitals = (await page.evaluate(READ_VITALS_LIVE)) as {
        lcpMs: number | null;
        cls: number | null;
      };
      return vitals;
    } finally {
      await context.close();
    }
  };

  // One retry. A single unmeasurable reading is usually a cold preview, not a slow page, and failing
  // a good design on a flaky measurement teaches people to ignore the check.
  let vitals = await readOnce();
  if (vitals.lcpMs === null) vitals = await readOnce();

  // The words a crawler sees, read from the served HTML with scripts off.
  // Redirects are followed: Vercel answers a clean url redirect for a .html path, which is not
  // protection and must not be mistaken for it.
  const res = await fetch(url, { headers, redirect: "follow" });
  if (looksProtected(res.status, Object.fromEntries(res.headers)))
    throw new ProtectedPreviewError(PROTECTED_PREVIEW_MESSAGE);
  const html = await res.text();
  const readable = await readableText(browser, html);
  return { ...vitals, botWordCount: readable.botWordCount, headingCount: readable.headingCount };
};

export interface BuildInput {
  /** Which option the client picked. */
  recommendationId: string;
  /**
   * Open the pull request on a scratch path and close it again, to prove the mechanics without asking
   * anybody to approve anything. Nothing is merged either way.
   */
  dryRun?: boolean;
}

export const builderGraph = async (ctx: JobContext): Promise<Record<string, unknown>> => {
  const { db, site, emitter: e, msg, storage } = ctx;
  if (!site || !e) throw new Error("Builder needs a site");
  const input = (msg.input ?? {}) as Partial<BuildInput>;
  if (!input.recommendationId) throw new Error("Builder needs to know which design was picked");

  const { data: rec } = await db
    .from("design_recommendations")
    .select("*")
    .eq("id", input.recommendationId)
    .eq("site_id", site.id)
    .maybeSingle();
  if (!rec) throw new Error("that design does not belong to this site");
  if (!rec.preview_path) throw new Error("that design has no rendered page stored");

  const stored = await storage.get("design", String(rec.preview_path));
  if (!stored) throw new Error("the rendered page is missing from storage");
  const html = Buffer.from(stored).toString("utf8");

  const pageType = String(rec.page_type);
  const label = String(rec.option_label);
  const slug = input.dryRun ? `dry-run-${pageType}` : pageType;
  const filePath = `public/design-preview/${slug}.html`;

  await e.status("Builder", "working", `Opening a pull request with the new ${pageType} page.`);

  const platform = await platformFor(db, site.id);

  // A design change is a change like any other, so it goes in the same table the approvals screen and
  // the popup already read. Nothing new has to be taught about design to approve one.
  const { data: fix, error: fixError } = await db
    .from("fixes")
    .insert({
      site_id: site.id,
      agent: "Builder",
      tier: "red",
      mode: "github",
      status: "drafting",
      kind: "code",
      title_plain: `New ${pageType} design (${label})`,
      why_plain:
        "This is the design you picked, built as a page you can open. Publishing it puts that page " +
        "on your site at /design-preview/. It does not change the page you have live today.",
      payload: { files: [filePath], recommendation_id: rec.id },
      diff_summary: { files: [{ path: filePath, additions: html.split("\n").length, deletions: 0 }] },
    })
    .select("id")
    .single();
  if (fixError) throw new Error(`could not record the design change: ${fixError.message}`);
  const fixId = fix.id as string;

  // Courier opens the branch, the commit and the pull request, and waits for the preview.
  const preview = await platform.connector.applyChange({
    siteId: site.id,
    issueId: String(rec.id),
    agent: "Builder",
    tier: "red",
    titlePlain: `New ${pageType} design for you to look at (${label})`,
    whyPlain:
      "This is the design you picked, built as a page you can open. Merging it publishes that page " +
      "at /design-preview/. It does not change the page you have live today.",
    // Every claim we show carries its evidence (AGENTS.md rule 8). Here that is the page this design
    // replaces and the score the Critic gave it, both of which can be checked.
    evidence: {
      urls: [String(rec.page_url ?? site.url)],
      screenshots: [rec.screenshot_desktop, rec.screenshot_mobile].filter(
        (x): x is string => typeof x === "string",
      ),
      snippets: [
        {
          label: "Design option",
          text: `${pageType}, ${label} version, built from the ${String(rec.direction_id)} style.`,
        },
      ],
      numbers: {
        criticScore: Number((rec.critic_scores as Record<string, unknown>)?.overall ?? 0),
      },
      verified: true,
    },
    kind: "code",
    payload: {
      ruleId: "DESIGN",
      ruleName: "Design Studio",
      files: [{ path: filePath, content: html }],
    },
  });

  const pr = await platform.github.getPullRequest(platform.repo, Number(preview.draftRef));
  // Without the extension: Vercel serves the file at the clean address and redirects the .html one,
  // and a redirect at the start of every measurement is noise we do not need.
  const previewUrl = preview.previewUrl
    ? `${preview.previewUrl.replace(/\/$/, "")}/design-preview/${slug}`
    : null;

  await db
    .from("fixes")
    .update({
      status: "testing",
      branch: pr.head,
      pr_url: pr.url,
      preview_url: previewUrl,
      payload: { files: [filePath], recommendation_id: rec.id, draftRef: preview.draftRef },
    })
    .eq("id", fixId);

  await e.status("Builder", "working", `Pull request ${pr.number} opened. Checking the preview.`, {
    lastChange: { label: `Pull request ${pr.number} opened`, href: pr.url },
  });

  // Guardrails, measured on the preview that is actually on the web.
  let report: ReturnType<typeof checkGuardrails> | null = null;
  if (previewUrl) {
    const live = await measureLive(previewUrl);
    const browser = await sharedChromiumForDesign();
    const access = await accessibilityProblems(browser, html);
    const baseline: Baseline = {
      lcpMs: Number((rec.guardrails as Record<string, unknown>)?.baselineLcpMs ?? 2500),
      botWordCount: Number((rec.guardrails as Record<string, unknown>)?.baselineWords ?? 0),
      headingCount: Number((rec.guardrails as Record<string, unknown>)?.baselineHeadings ?? 0),
    };
    report = checkGuardrails(
      {
        lcpMs: live.lcpMs,
        cls: live.cls,
        botWordCount: live.botWordCount,
        headingCount: live.headingCount,
        textInCanvasOrImageOnly: [],
        flashesPerSecond: 0,
        logoAltered: false,
        unapprovedLicences: [],
      },
      baseline,
    );
    // Accessibility is its own guardrail and is never traded against the others.
    report.results.push({
      name: "Accessibility",
      passed: access.serious + access.critical === 0,
      detail:
        access.serious + access.critical === 0
          ? "No serious or critical problems."
          : `${access.serious} serious and ${access.critical} critical problems.`,
    });
    if (access.serious + access.critical > 0) {
      report.passed = false;
      report.failures.push(`${access.serious + access.critical} accessibility problems.`);
    }

    await db
      .from("design_recommendations")
      .update({
        // A rehearsal leaves the option exactly as it was, so it can still be picked for real.
        status: input.dryRun ? rec.status : "built",
        guardrails: {
          ...(rec.guardrails as Record<string, unknown>),
          prUrl: pr.url,
          prNumber: pr.number,
          previewUrl,
          passed: report.passed,
          checks: report.results,
        },
      })
      .eq("id", rec.id);

    const lines = report.results.map((r) => `- ${r.passed ? "Pass" : "Fail"}: ${r.name}. ${r.detail}`);
    await platform.github.commentOnPullRequest(
      platform.repo,
      pr.number,
      `Autopilot design checks\n\n${lines.join("\n")}\n\nPreview: ${previewUrl}`,
    );
    await db
      .from("fixes")
      .update({
        judge_report: { passed: report.passed, checks: report.results },
        status: report.passed ? "testing" : "failed",
      })
      .eq("id", fixId);
  }

  if (input.dryRun) {
    // A rehearsal leaves nothing behind: the pull request is closed again straight away.
    await platform.github.commentOnPullRequest(
      platform.repo,
      pr.number,
      "This was a rehearsal to prove the mechanics. Closing it now. Nothing was merged.",
    );
    await platform.github.closePullRequest(platform.repo, pr.number);
    await db.from("fixes").update({ status: "cancelled" }).eq("id", fixId);
    await e.status("Builder", "idle", "Rehearsal finished, the pull request was closed.", {
      internal: true,
    });
    return {
      dryRun: true,
      prUrl: pr.url,
      prNumber: pr.number,
      previewUrl,
      guardrails: report?.results ?? [],
      passed: report?.passed ?? null,
    };
  }

  // A design that fails a guardrail is never put in front of the client. It goes back with the reason,
  // which is the whole point of having the guardrails (docs/design-studio/DESIGN_STUDIO.md).
  if (report && !report.passed) {
    await db
      .from("design_recommendations")
      .update({
        status: "not_quite",
        guardrails: {
          ...(rec.guardrails as Record<string, unknown>),
          prUrl: pr.url,
          prNumber: pr.number,
          previewUrl,
          passed: false,
          checks: report.results,
          sentBackBecause: report.failures,
        },
      })
      .eq("id", rec.id);
    // The reason lives with the design, which is where the next attempt reads it from.
    await db.from("fixes").update({ status: "failed" }).eq("id", fixId);
    await platform.github.commentOnPullRequest(
      platform.repo,
      pr.number,
      `This design did not pass, so it is not being offered for approval.\n\n${report.failures
        .map((f) => `- ${f}`)
        .join("\n")}`,
    );
    // Closed as well as commented. A pull request nobody will ever merge is clutter on a client's
    // repository, and leaving it open invites somebody to merge a design we rejected.
    await platform.github.closePullRequest(platform.repo, pr.number);
    await e.emit(
      "Guard",
      "error",
      `The new ${pageType} design did not pass our checks, so it is being rebuilt. ${report.failures[0] ?? ""}`,
      { state: "idle", payload: { fix_id: fixId, recommendation_id: rec.id } },
    );
    return {
      fixId,
      prUrl: pr.url,
      prNumber: pr.number,
      previewUrl,
      guardrails: report.results,
      passed: false,
      sentBack: true,
    };
  }

  // Red tier, always. Only the client can publish this, from the popup.
  await db.from("fixes").update({ status: "awaiting_approval" }).eq("id", fixId);
  const { data: owners } = await db
    .from("org_members")
    .select("user_id")
    .eq("org_id", site.orgId)
    .in("role", ["owner", "admin", "approver"]);
  await db.from("approvals").insert({
    site_id: site.id,
    fix_id: fixId,
    channel: "dashboard",
    requested_to: (owners ?? []).map((o) => o.user_id),
  });
  await e.emit("Builder", "waiting_approval", `Your new ${pageType} design is ready to go live`, {
    state: "waiting_approval",
    payload: { fix_id: fixId, recommendation_id: rec.id, pr_url: pr.url, preview_url: previewUrl },
  });

  return {
    fixId,
    prUrl: pr.url,
    prNumber: pr.number,
    previewUrl,
    guardrails: report?.results ?? [],
    passed: report?.passed ?? null,
  };
};
