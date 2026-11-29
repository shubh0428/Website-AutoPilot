// Google service account access tokens (OAuth 2.0 JWT bearer flow). One Google Cloud project with
// Search Console API, Analytics Data API and Business Profile APIs enabled (spec section 12).
import { createSign } from "node:crypto";

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export type Fetch = typeof fetch;

const b64 = (s: string | Buffer) =>
  Buffer.from(s).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

export function parseServiceAccount(json: string | undefined): ServiceAccount | null {
  if (!json) return null;
  try {
    const sa = JSON.parse(json) as ServiceAccount;
    return sa.client_email && sa.private_key ? sa : null;
  } catch {
    return null;
  }
}

/** Plain English reason a GOOGLE_SERVICE_ACCOUNT_JSON value cannot be used, or null when it is fine. Never echoes the value. */
export function serviceAccountProblem(json: string | undefined): string | null {
  if (!json) return "GOOGLE_SERVICE_ACCOUNT_JSON is not set, so Google data is switched off.";
  let parsed: Partial<ServiceAccount>;
  try {
    parsed = JSON.parse(json) as Partial<ServiceAccount>;
  } catch {
    return "GOOGLE_SERVICE_ACCOUNT_JSON is set but is not valid JSON. Paste the whole key file as one line.";
  }
  if (!parsed.client_email)
    return "GOOGLE_SERVICE_ACCOUNT_JSON has no client_email: it is not a service account key.";
  if (!parsed.private_key?.includes("PRIVATE KEY"))
    return "GOOGLE_SERVICE_ACCOUNT_JSON has no private_key: it is not a service account key.";
  return null;
}

/** What went wrong with a Google call, so a missing API is never mistaken for missing access. */
export type GoogleFailureKind = "api_disabled" | "no_access" | "bad_key" | "other";

export class GoogleApiError extends Error {
  override name = "GoogleApiError";
  constructor(
    message: string,
    readonly status: number,
    readonly kind: GoogleFailureKind,
    readonly reason: string | null,
  ) {
    super(message);
  }
}

interface GoogleErrorBody {
  error?:
    | string
    | {
        message?: string;
        status?: string;
        errors?: { reason?: string }[];
        details?: { reason?: string }[];
      };
  error_description?: string;
}

/** Reads Google's error body (it never contains our key) and classifies it. */
async function failure(res: Response, what: string, tokenCall: boolean): Promise<GoogleApiError> {
  const body = (await res.json().catch(() => null)) as GoogleErrorBody | null;
  const err = body?.error;
  const detail = typeof err === "string" ? err : err?.status;
  const text = (typeof err === "string" ? (body?.error_description ?? err) : (err?.message ?? "")).slice(
    0,
    240,
  );
  const reason =
    (typeof err === "object" ? (err?.details?.[0]?.reason ?? err?.errors?.[0]?.reason) : null) ??
    detail ??
    null;
  let kind: GoogleFailureKind = "other";
  if (tokenCall) kind = "bad_key";
  else if (
    reason === "SERVICE_DISABLED" ||
    reason === "accessNotConfigured" ||
    /has not been used in project|is disabled|API has not been enabled/i.test(text)
  )
    kind = "api_disabled";
  else if (res.status === 401 || res.status === 403 || res.status === 404) kind = "no_access";
  return new GoogleApiError(
    `${what} failed with status ${res.status}${reason ? ` (${reason})` : ""}${text ? `: ${text}` : ""}`,
    res.status,
    kind,
    reason,
  );
}

export class GoogleAuth {
  private cache = new Map<string, { token: string; exp: number }>();

  constructor(
    private readonly sa: ServiceAccount,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  get email() {
    return this.sa.client_email;
  }

  async token(scope: string): Promise<string> {
    const hit = this.cache.get(scope);
    if (hit && hit.exp - Date.now() > 60_000) return hit.token;
    const now = Math.floor(Date.now() / 1000);
    const uri = this.sa.token_uri ?? "https://oauth2.googleapis.com/token";
    const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({ iss: this.sa.client_email, scope, aud: uri, iat: now, exp: now + 3600 }))}`;
    const signer = createSign("RSA-SHA256");
    signer.update(unsigned);
    const assertion = `${unsigned}.${b64(signer.sign(this.sa.private_key.replace(/\\n/g, "\n")))}`;
    const res = await this.fetchImpl(uri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
    if (!res.ok) throw await failure(res, "Google token request", true);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.cache.set(scope, { token: j.access_token, exp: Date.now() + j.expires_in * 1000 });
    return j.access_token;
  }

  async call<T>(scope: string, method: string, url: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${await this.token(scope)}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw await failure(res, `Google API ${method} ${new URL(url).pathname}`, false);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}
