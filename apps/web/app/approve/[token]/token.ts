import "server-only";
import { createHash } from "node:crypto";

/** Approval link tokens are random base64url or hex strings; anything else is not ours. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;

/** sha256 hex of the token, as stored in approval_links.token_sha256. Null for malformed tokens. */
export function tokenHash(token: string): string | null {
  return TOKEN_SHAPE.test(token) ? createHash("sha256").update(token).digest("hex") : null;
}
