// Tiny HTTP kit shared by the CMS sandboxes (Webflow, Sanity, Contentful, Strapi). Each sandbox is one local
// server on a random port that answers the platform's API and serves the public site from the same state.
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export interface SandboxRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface SandboxReply {
  status: number;
  json?: unknown;
  html?: string;
  headers?: Record<string, string>;
}

export interface SandboxServer {
  origin: string;
  close: () => Promise<void>;
}

export const json = (status: number, body: unknown, headers?: Record<string, string>): SandboxReply => ({
  status,
  json: body,
  headers,
});
export const html = (status: number, body: string): SandboxReply => ({ status, html: body });

/** Bearer token check shared by every sandbox API. */
export function bearer(req: SandboxRequest): string | null {
  const h = req.headers.authorization;
  return typeof h === "string" && h.startsWith("Bearer ") ? h.slice(7) : null;
}

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

/** The tiny public site every headless sandbox serves at /blog/<slug>. */
export function renderPost(post: { title: string; body: string; description?: string }): string {
  const meta = post.description ? `<meta name="description" content="${escapeHtml(post.description)}">` : "";
  return `<!doctype html><html><head><title>${escapeHtml(post.title)}</title>${meta}</head><body><article><h1>${escapeHtml(post.title)}</h1><div>${escapeHtml(post.body)}</div></article></body></html>`;
}

export const notFoundPage = () =>
  html(
    404,
    "<!doctype html><html><head><title>Not found</title></head><body><h1>Not found</h1></body></html>",
  );

export async function startSandbox(
  handle: (req: SandboxRequest) => SandboxReply | Promise<SandboxReply>,
): Promise<SandboxServer> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      let reply: SandboxReply;
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        const url = new URL(req.url ?? "/", "http://sandbox.local");
        const body: unknown = raw ? JSON.parse(raw) : undefined;
        reply = await handle({
          method: req.method ?? "GET",
          path: decodeURIComponent(url.pathname),
          query: url.searchParams,
          headers: req.headers,
          body,
        });
      } catch (e) {
        reply = json(400, { message: `Sandbox could not handle the request: ${(e as Error).message}` });
      }
      const headers: Record<string, string> = { ...reply.headers };
      let out = "";
      if (reply.html !== undefined) {
        headers["content-type"] = "text/html; charset=utf-8";
        out = reply.html;
      } else if (reply.json !== undefined) {
        headers["content-type"] ??= "application/json";
        out = JSON.stringify(reply.json);
      }
      res.writeHead(reply.status, headers);
      res.end(out);
    });
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", listening.resolve);
  await listening.promise;
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => {
      const closed = Promise.withResolvers<void>();
      server.closeAllConnections();
      server.close((e) => (e ? closed.reject(e) : closed.resolve()));
      return closed.promise;
    },
  };
}
