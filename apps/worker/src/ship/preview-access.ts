// Vercel Deployment Protection: a client can require a Vercel login on preview deployments. The Judge and
// Sentinel then get a 302 to a login page instead of the page they must test. Vercel's answer is
// "Protection Bypass for Automation": one secret per project, sent as a header on every request.
// Set VERCEL_AUTOMATION_BYPASS_SECRET on the worker; nothing is sent when it is not set.
// Docs: Vercel project settings, Deployment Protection, Protection Bypass for Automation.

const HEADER = "x-vercel-protection-bypass";
// Vercel also accepts x-vercel-set-bypass-cookie, but asking for the cookie makes it answer 307 and
// redirect to the same address. The Judge read that redirect as a broken page, so only the plain
// header is sent: it returns the page itself with 200.

/** True for a Vercel preview address, the only place the secret is ever sent. */
export function isVercelPreview(url: string): boolean {
  try {
    return /(^|\.)vercel\.app$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Headers that open a protected Vercel preview, or none. The secret never goes to a client's own domain,
 * only to vercel.app preview addresses.
 */
export function previewHeaders(url: string): Record<string, string> {
  const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (!secret || !isVercelPreview(url)) return {};
  return { [HEADER]: secret };
}

/** True when a page answered with a Vercel login redirect, so the test would have been meaningless. */
export function looksProtected(status: number, headers: Record<string, string>): boolean {
  if (status !== 302 && status !== 401) return false;
  const location = headers["location"] ?? "";
  return /vercel\.com\/sso|_vercel\/sso|\/sso-api/i.test(location) || status === 401;
}

export const PROTECTED_PREVIEW_MESSAGE =
  "This preview asks for a Vercel login, so it cannot be tested. In the Vercel project, open Settings, Deployment Protection, and either allow previews or create a Protection Bypass for Automation secret for us.";

/** The preview could not be opened because it asks for a Vercel login. Not retryable. */
export class ProtectedPreviewError extends Error {
  override name = "ProtectedPreviewError";
}
