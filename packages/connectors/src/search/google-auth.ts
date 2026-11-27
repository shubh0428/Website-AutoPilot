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
    if (!res.ok) throw new Error(`Google token request failed with status ${res.status}`);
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
    if (!res.ok)
      throw Object.assign(
        new Error(`Google API ${method} ${new URL(url).pathname} failed with status ${res.status}`),
        { status: res.status },
      );
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}
