// After every deploy (spec section 12): resubmit the sitemap, ping IndexNow, inspect changed URLs.
// Each search connector that is connected for the site runs its afterDeploy; missing ones are reported
// on Radar's card instead of silently skipped.
import type { SearchConnector } from "@autopilot/core";
import type { JobContext } from "../runtime/context";
import { searchConnectorsFor, searchIsMock } from "./search";

export async function afterDeploy(ctx: JobContext, changedUrls: string[]): Promise<void> {
  const { site, emitter: e } = ctx;
  if (!site || !e || !changedUrls.length) return;
  const { connectors, missing } = await searchConnectorsFor(ctx);
  await e.status(
    "Radar",
    "working",
    `Telling search engines about ${changedUrls.length} changed page${changedUrls.length === 1 ? "" : "s"}`,
  );
  for (const c of connectors as SearchConnector[]) {
    try {
      await c.afterDeploy?.(site.id, changedUrls);
      const told = `${c.kind.toUpperCase()}: told about the changed pages`;
      await e.emit("Radar", "tool_call", searchIsMock() ? `${told} (mock, nothing was sent)` : told, {
        payload: { urls: changedUrls.slice(0, 20) },
      });
    } catch (err) {
      await e.emit(
        "Radar",
        "error",
        `${c.kind.toUpperCase()} did not accept the update: ${(err as Error).message}`,
      );
    }
  }
  if (missing.length) {
    await e.status(
      "Radar",
      "blocked",
      `Connect ${missing.join(" and ")} so Google and Bing hear about changes the same day`,
      { blockedBy: missing[0] },
    );
  } else {
    await e.status("Radar", "idle", "Search engines were told about the change", {
      payload: { phase: "done" },
    });
  }
}
