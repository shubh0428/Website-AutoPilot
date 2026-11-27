# Website AutoPilot (Autopilot Core)

Paste a URL. A team of 22 AI agents finds every SEO and GEO problem on the site, fixes it through safe, reviewable changes, tells Google and Bing, and keeps watching search rankings and AI assistant answers so the fixes stick.

- Specification: [AUTOPILOT_CORE_BUILD_SPEC.md](AUTOPILOT_CORE_BUILD_SPEC.md)
- Where the build stands: [PROGRESS.md](PROGRESS.md)
- Keys and access still needed: [BLOCKERS.md](BLOCKERS.md)
- Defaults chosen: [DECISIONS.md](DECISIONS.md)
- Rules for coding agents: [AGENTS.md](AGENTS.md); design system: [DESIGN.md](DESIGN.md)

## Layout

| Path                  | What it is                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `apps/web`            | Next.js dashboard, marketing page, free scan, API routes and webhooks (Vercel)                              |
| `apps/worker`         | Queue worker: the agents' graphs, crawler, renderer, connectors (Railway, Docker)                           |
| `packages/core`       | Shared contracts, agents, bots, tiers, scores                                                               |
| `packages/rules`      | The 32 rule problem library                                                                                 |
| `packages/agents`     | Fix agents, Judge, Oracle analysis, growth logic                                                            |
| `packages/connectors` | GitHub, Vercel, database, search, AI assistants, edge, WordPress, Shopify, Webflow, headless CMS, messaging |
| `supabase/migrations` | Database schema with Row Level Security                                                                     |

## Try it locally (no keys needed)

`bash scripts/demo-up.sh` starts local Supabase, the dashboard on http://localhost:3100 and the worker with every outside service mocked, creates the Studio Nord demo and prints the login. `bash scripts/demo-down.sh` stops it; `--reset` on demo-up starts fresh. `scripts/demo-scan.sh <url>` runs a read only scan of a public site, `scripts/demo-fix.sh` runs the fix pipeline for you to approve. Step by step checklist: [LOCAL_TEST_GUIDE.md](LOCAL_TEST_GUIDE.md).

## Run it locally (development)

```
pnpm install
supabase start
bash scripts/serve-local.sh build     # dashboard on http://localhost:3100
bash scripts/serve-local.sh worker    # the agents
pnpm test && pnpm test:integration && pnpm e2e
```

## Deploy

**Database** (already done for every migration in this repo): `DBURL=$(node scripts/lib/db-url.mjs)` refuses any project other than `oldayrdkjefalcsqsjow`, then `supabase db push --db-url "$DBURL" --include-seed`. Check with `pnpm tsx scripts/remote-smoke.ts`.

**Web on Vercel:** import the GitHub repo, root directory `apps/web`, framework Next.js, install command `pnpm install` (the monorepo root is detected). Environment variables (names in `.env.example`, sections marked web): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_URL`, plus Stripe, GitHub App and webhook secrets when you have them. Then add `https://<your domain>/auth/confirm` and `/auth/callback` to Supabase Auth redirect URLs.

**Worker on Railway:** `railway login`, `railway init`, `railway up` from the repo root. `railway.json` builds `apps/worker/Dockerfile` (Playwright Chromium included) and health checks `/health`. Variables (names in `.env.example`, sections marked worker): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY` and the connector keys. Leave each `*_MOCK` flag unset in production; a missing key shows as a blocked agent card instead of fake data.

## The next 5 things the owner does

1. Log in to Vercel and Railway (`vercel login`, `railway login`) or connect the repo in both dashboards, and deploy as above (BLOCKERS 1 to 3).
2. Add the Anthropic API key (BLOCKERS 4): it turns on real writing for Scribe, Polyglot, Herald and title experiments.
3. Fill in `docs/test-site.md` for the interior design test site and create the GitHub App plus a Vercel token for it (BLOCKERS 5, 6, 15), then run the P3 acceptance on the real site.
4. Create the Google service account and add it to Search Console and GA4 for the test site; set the IndexNow key (BLOCKERS 7, 8).
5. Decide the plan prices and create Stripe products, then add the Resend key so weekly reports and approval links go out (BLOCKERS 12, 14; D46).
