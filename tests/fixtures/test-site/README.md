# Local test site (P3 scenario)

A small static site served by the mock Vercel platform (`packages/connectors/src/vercel/mock.ts`) from the mock
GitHub repo. It stands in for the interior design test site until its real GitHub repo and Vercel project are
connected (BLOCKERS.md). Known problems: no 404 page (soft 404 on the host), a dead link to /old-portfolio,
GPTBot blocked, no sitemap, no llms.txt, no Organization schema, a home page without an H1, a weak title, short
descriptions, images without alt text and no lazy loading.
