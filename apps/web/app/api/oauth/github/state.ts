import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

// Signed `state` for the GitHub App install round trip: which site, which user, and until when. GitHub sends
// it back to the callback unchanged; the HMAC proves we issued it, so nobody can attach an installation to a
// site they do not own.

const TTL_MS = 30 * 60 * 1000;

const payloadSchema = z.object({ s: z.string().uuid(), u: z.string().uuid(), e: z.number().int() });

function key(): Buffer {
  const own = process.env.GITHUB_STATE_SECRET;
  if (own) return Buffer.from(own);
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!service) throw new Error("GITHUB_STATE_SECRET or SUPABASE_SERVICE_ROLE_KEY must be set");
  // Derived key: the service role key itself never signs anything that leaves the server.
  return createHmac("sha256", service).update("autopilot-core github install state v1").digest();
}

const mac = (body: string) => createHmac("sha256", key()).update(body).digest("base64url");

export function signState(siteId: string, userId: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ s: siteId, u: userId, e: now + TTL_MS })).toString("base64url");
  return `${body}.${mac(body)}`;
}

/** The site id when the state is ours, unexpired and issued to this user; null otherwise. */
export function verifyState(state: string | null, userId: string, now = Date.now()): string | null {
  if (!state) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(mac(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = payloadSchema.safeParse(json);
  if (!parsed.success || parsed.data.e < now || parsed.data.u !== userId) return null;
  return parsed.data.s;
}
