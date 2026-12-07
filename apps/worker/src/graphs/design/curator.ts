// Curator: takes candidate patterns, describes them in plain words, builds each on an isolated test
// page and runs the test lab. Passing patterns become approved and may be offered to clients. Failing
// ones are parked with the reason recorded.
//
// This is our own engineering, not an action on anybody's site, so every event it emits is internal
// (AGENTS.md rule 10) and it runs under the reserved platform site.

import type { Pattern } from "@autopilot/design-brain";
import type { JobContext } from "../../runtime/context";
import { sharedChromiumForDesign } from "./browser";
import { runTestLab, verdictFor } from "./testlab";

/**
 * Railway gives us 8 GB. We stop well before that, because a worker killed for memory loses the job and
 * tells nobody why. Stopping on purpose leaves a clear message instead.
 */
export const MEMORY_STOP_GB = 6;

export const memoryUsedGb = (): number => process.memoryUsage().rss / 1024 ** 3;

/** One isolated page holding one pattern, with nothing else on it to blame for a bad score. */
export const testPageHtml = (pattern: Pattern, body: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Test lab: ${pattern.name}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; color: #111; background: #fff; }
  /* The base any real page has. Without it every image overflows a phone and the lab would blame the
     pattern for the harness's own mistake. */
  img, svg, video, canvas { max-width: 100%; height: auto; display: block; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
</style>
</head>
<body>${body}</body>
</html>`;

interface CurateInput {
  /** Limit a run to named patterns. Without it, every candidate is tested. */
  patternIds?: string[];
  /** How many to test in one run, so a weekly scan cannot run for hours. */
  limit?: number;
}

export const curatorGraph = async (ctx: JobContext): Promise<Record<string, unknown>> => {
  const { db, emitter, msg } = ctx;
  const input = (msg.input ?? {}) as CurateInput;
  const limit = Math.min(input.limit ?? 20, 60);

  let query = db.from("design_patterns").select("*").eq("status", "candidate").limit(limit);
  if (input.patternIds?.length) query = db.from("design_patterns").select("*").in("id", input.patternIds);
  const { data: rows, error } = await query;
  if (error) throw new Error(`could not read candidate patterns: ${error.message}`);

  const candidates = (rows ?? []) as unknown as Pattern[];
  if (candidates.length === 0) {
    await emitter?.emit("Critic", "status", "No design patterns are waiting to be tested.", {
      internal: true,
    });
    return { tested: 0, approved: 0, parked: 0 };
  }

  await emitter?.status("Critic", "working", `Testing ${candidates.length} design patterns.`, {
    internal: true,
  });

  const browser = await sharedChromiumForDesign();
  let approved = 0;
  let parked = 0;
  const stopped: string[] = [];

  for (const pattern of candidates) {
    // Checked before each pattern rather than once, because a heavy three dimensional pattern is
    // exactly the kind that pushes memory up, and we would rather stop than be killed.
    const used = memoryUsedGb();
    if (used > MEMORY_STOP_GB) {
      stopped.push(pattern.id);
      await emitter?.emit(
        "Critic",
        "status",
        `Stopped testing at ${used.toFixed(2)} GB of memory, before anything crashed. ${
          candidates.length - approved - parked
        } patterns still to test.`,
        { internal: true },
      );
      break;
    }

    const html = testPageHtml(pattern, renderCandidate(pattern));
    const result = await runTestLab(browser, pattern, html);
    const verdict = verdictFor(result);

    await db
      .from("design_patterns")
      .update({
        status: verdict.status,
        status_reason: verdict.reason,
        test_lab: {
          lcpMs: result.lcpMs,
          cls: result.cls,
          axeSerious: result.axeSerious + result.axeCritical,
          reducedMotionOk: result.reducedMotionOk,
          viewportsOk: result.viewportsOk,
          testedAt: result.testedAt,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", pattern.id);

    if (verdict.status === "approved") approved += 1;
    else parked += 1;
  }

  await emitter?.status(
    "Critic",
    "idle",
    `Design patterns tested. ${approved} approved, ${parked} parked.`,
    { internal: true },
  );

  return { tested: approved + parked, approved, parked, stoppedEarly: stopped.length > 0 };
};

/**
 * Builds the markup for a candidate. Patterns we wrote carry their own markup; anything marked as
 * inspiration is never built, because it would mean copying somebody else's code.
 */
const renderCandidate = (pattern: Pattern): string => {
  if (pattern.licence === "inspiration-only")
    return `<main><h1>${pattern.name}</h1><p>Inspiration only. Rebuild as our own code before testing.</p></main>`;
  return `<main>
  <h1>${pattern.name}</h1>
  <p>${pattern.description}</p>
  <section data-pattern="${pattern.id}" data-section="${pattern.sectionType}">
    <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='450'%3E%3Crect width='800' height='450' fill='%23ddd'/%3E%3C/svg%3E" width="800" height="450" alt="Placeholder used only in the test lab">
  </section>
</main>`;
};
