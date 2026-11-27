// HTTP for the growth agents. Third party APIs (Google Business Profile, GA4 Admin, DataForSEO) go through
// one injectable fetch so tests fake them; third party pages are read politely and never on private paths.
import type { Fetch } from "@autopilot/connectors";
import { isPrivatePath } from "@autopilot/rules";
import { politeFetch } from "../../sense/http";

let apiFetch: Fetch = fetch;
let pageFetch: Fetch | null = null;

/** Test seam: route API calls and mention page reads through a fake HTTP layer. */
export function setGrowthFetch(f: Fetch | null) {
  apiFetch = f ?? fetch;
  pageFetch = f;
}

/** The fetch third party API clients should use right now. */
export function growthFetch(): Fetch {
  return apiFetch;
}

/** A third party page as HTML, or null when it is private, blocked or not a page. */
export async function readPage(url: string, signal?: AbortSignal): Promise<string | null> {
  if (isPrivatePath(url)) return null;
  try {
    if (pageFetch) {
      const res = await pageFetch(url, { signal });
      return res.ok ? await res.text() : null;
    }
    const res = await politeFetch(url, { signal, timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024 });
    return res.status < 400 ? res.body : null;
  } catch {
    return null;
  }
}
