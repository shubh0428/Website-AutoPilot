// A database backed sandbox site (spec section 26 stand in for "the test site's database"): a schema in the
// LOCAL Postgres with content, user and lead tables, and a tiny web server that renders published posts.
// The content role is created with the SQL the product generates (scopedRoleSql), so tests prove the
// connector cannot read or write user and lead tables.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { scopedRoleSql } from "../packages/connectors/src/database/classify";

export interface DbSite {
  schema: string;
  adminUrl: string;
  contentUrl: string; // connection string for the least privilege role
  origin: string;
  close(): Promise<void>;
}

export async function startDbSite(adminUrl: string): Promise<DbSite> {
  const schema = `sandbox_${Math.random().toString(36).slice(2, 8)}`;
  const role = `${schema}_content`;
  const password = `pw_${Math.random().toString(36).slice(2)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create schema ${schema}`);
  await admin.query(`create table ${schema}.posts (id serial primary key, slug text unique not null, title text not null, description text,
    body text not null, jsonld jsonb, image_url text, image_alt text, published boolean not null default false, created_at timestamptz default now())`);
  await admin.query(`create table ${schema}.users (id serial primary key, email text, password_hash text)`);
  await admin.query(`create table ${schema}.leads (id serial primary key, email text, message text)`);
  await admin.query(
    `insert into ${schema}.posts (slug, title, body, published) values ('welcome', 'Welcome to Studio Nord', 'We design calm homes.', true)`,
  );
  await admin.query(
    `insert into ${schema}.leads (email, message) values ('private@example.com', 'never read me')`,
  );
  await admin.query(
    scopedRoleSql(role, [`${schema}.posts`]).replace("'CHOOSE_A_STRONG_PASSWORD'", `'${password}'`),
  );

  const server: Server = createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const c = new pg.Client({ connectionString: adminUrl });
    await c.connect();
    try {
      if (path === "/sitemap.xml") {
        const r = await c.query(`select slug from ${schema}.posts where published order by id`);
        res.writeHead(200, { "content-type": "application/xml" });
        res.end(
          `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${r.rows.map((x) => `<url><loc>${origin}/blog/${x.slug}</loc></url>`).join("")}</urlset>`,
        );
        return;
      }
      const m = path.match(/^\/blog\/([a-z0-9-]+)$/);
      const r = m
        ? await c.query(`select * from ${schema}.posts where slug = $1 and published`, [m[1]])
        : { rows: [] };
      const post = r.rows[0];
      if (!post) {
        res.writeHead(404, { "content-type": "text/html" });
        res.end("<h1>Not found</h1>");
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="en"><head><title>${post.title}</title><meta name="description" content="${post.description ?? ""}">
${post.jsonld ? `<script type="application/ld+json">${JSON.stringify(post.jsonld)}</script>` : ""}</head>
<body><main><h1>${post.title}</h1>${post.image_url ? `<img src="${post.image_url}" alt="${post.image_alt ?? ""}">` : ""}<article>${post.body}</article></main></body></html>`);
    } finally {
      await c.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const u = new URL(adminUrl);
  u.username = role;
  u.password = password;
  return {
    schema,
    adminUrl,
    contentUrl: u.toString(),
    origin,
    async close() {
      server.close();
      await admin.query(`drop schema ${schema} cascade`);
      await admin.query(`drop role ${role}`);
      await admin.end();
    },
  };
}
