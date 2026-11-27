# PROGRESS.md

Where the Autopilot Core build stands. Read this first when resuming. Spec: `AUTOPILOT_CORE_BUILD_SPEC.md`. Defaults chosen: `DECISIONS.md`. Missing keys: `BLOCKERS.md`.

## Status by phase

| Phase                                | Status                                                                 | How it was tested                                                                                                                                                                                                                                    | Screenshots                                |
| ------------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| P0 Foundation                        | Done, deploy blocked (Vercel and Railway logins, see BLOCKERS 1 and 2) | Unit tests, local integration tests (RLS isolation on all 47 tables, queue to worker to Realtime round trip, kill switch), Playwright e2e (sign in, onboarding, live floor), UI self check, remote smoke test against project `oldayrdkjefalcsqsjow` | [docs/screenshots/p0](docs/screenshots/p0) |
| P1 Free scan and sensing             | Done, test site run blocked (no test site URL yet, BLOCKERS)           | 119 rule unit tests incl. the RichKey baseline acceptance test, worker integration tests (free scan and full scan of a local fixture site), e2e free scan, UI self check                                                                             | [docs/screenshots/p1](docs/screenshots/p1) |
| P2 Dashboard and Agent Floor         | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P3 GitHub + Vercel fix pipeline      | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P4 Search platforms                  | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P5 GEO engine                        | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P6 Database connector and content    | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P7 Remaining agents and capabilities | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P8 More connectors                   | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P9 Productise                        | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |

## Resume here

Next step: **P2 Dashboard and Agent Floor** (section 25). P3 groundwork already exists: `packages/connectors` (GitHub App REST client, GitHub and Vercel mocks, GitHub + Vercel SiteConnector with contract tests) and `packages/agents/src/fix` (fixers for Gatekeeper, Cartographer, Marker, Scribe, Lantern, Sprinter) plus `packages/agents/src/judge.ts`, all unit tested. The local test site fixture for the P3 scenario is `tests/fixtures/test-site`.

## How to run locally

```
pnpm install
supabase start                 # local Postgres, Auth, Realtime, Storage (Docker)
pnpm test && pnpm test:integration && pnpm e2e
bash scripts/serve-local.sh build   # web on http://localhost:3100 against the local stack
bash scripts/serve-local.sh worker  # worker against the local stack
```

Remote database: `DBURL=$(node scripts/lib/db-url.mjs)` (refuses anything that is not `oldayrdkjefalcsqsjow`), then `supabase db push --db-url "$DBURL" --include-seed`. Remote smoke test: `pnpm tsx scripts/remote-smoke.ts`.

---

## P0 Foundation

**Plan:** pnpm and Turborepo monorepo; CI with typecheck, lint, Prettier, unit tests, dash check, slop lint, contrast check, gitleaks, integration and e2e; all section 20 tables as SQL migrations with RLS; Supabase Auth with magic link; AGENTS.md and DESIGN.md before any UI; worker skeleton on pgmq; Realtime wiring proven by a demo job that moves cards on the Agent Floor; deploy configs for Vercel and Railway; `.env.example`.

**Built**

- Monorepo: `apps/web` (Next.js 16 App Router, Tailwind 4), `apps/worker` (Node, LangGraph, pgmq consumer, Dockerfile, `railway.json`), `packages/core` (section 21 contracts, bots, agents, tiers, scores, job schema, niche prompts), `packages/rules` (32 rule catalog), `packages/agents` (registry and ownership), `packages/ui` (tokens and WCAG contrast math).
- Database (`supabase/migrations/2026112700000{1..5}`): every section 20 table, plus reference tables and `site_locks`; RLS on all 47 public tables through `private.is_org_member` and `private.has_org_role`; `org_id` filled from `site_id` by trigger; insert only `audit_log`; pgmq queues `scan, diagnose, fix, publish, watch, oracle, report, webhook` behind service role wrappers; `request_job`, `create_org`, `set_kill_switch`, `record_agent_event`, site lock and Vault wrappers; Realtime on `agent_events`, `agent_status`, `fixes`, `approvals`, `issues`; six private Storage buckets; seed of rules, agents, bots and niche prompts generated from the packages.
- Worker: polls all queues with bounded concurrency, idempotent runs, retries with backoff for network errors only, per site write lock, kill switch watcher (AbortSignal), daily budget stop, cost meter, mock LLM when no Anthropic key, health endpoint for Railway.
- Web: magic link sign in (`/auth/confirm` token hash and `/auth/callback` PKCE), onboarding that creates a workspace and site, Agent Floor with 22 live cards grouped by layer, pipeline strip, activity stream, agent drawer, handoff beam, number tickers, done flash, URL state for the selected agent, Realtime batched every 250 ms with resync after subscribe.
- Quality gates: `scripts/check-dashes.sh`, `scripts/slop-lint.ts`, `scripts/check-contrast.ts`, `scripts/ui-selfcheck.ts` (390, 768, 1440 px, axe-core, guideline checks, runtime slop checks), `.github/workflows/ci.yml`.
- Docs: `AGENTS.md`, `DESIGN.md`, `docs/design-tools.md` (every design tool checked for source, licence and activity).

**Acceptance**

| Criterion                                                                          | Result                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign in works                                                                      | e2e `e2e/p0-floor.spec.ts`: signed out visitor is sent to /sign-in, magic link sign in lands on onboarding, workspace created                                                                                                                                      |
| A test job from the dashboard moves a demo card through queued, working, done live | Same e2e: Run test job moves Conductor to queued and working, Scout to working, then Conductor shows Done, all over Realtime from the real worker. Integration test `tests/integration/roundtrip.test.ts` checks the same through a user's Realtime subscription   |
| RLS proves one org cannot read another's rows                                      | `tests/integration/rls.test.ts`: RLS on every table, no cross org reads on any table with `org_id`, no cross org writes, anonymous reads nothing, viewers cannot change or start jobs, users cannot call queue or Vault functions, audit log insert only           |
| Deploy web to Vercel and worker to Railway                                         | Blocked: no Vercel or Railway login on this machine. Configs are ready (`railway.json`, `apps/worker/Dockerfile`, Vercel root `apps/web`). Remote database is live and passed the smoke test (`scripts/remote-smoke.ts`: run succeeded, 22 cards, done phase seen) |
| UI self check                                                                      | 15 screenshots, 0 problems, 0 warnings: [docs/screenshots/p0/selfcheck.json](docs/screenshots/p0/selfcheck.json)                                                                                                                                                   |

---

## P1 Free scan and sensing

**Plan:** shared page extraction, robots, sitemap and stack detection in `packages/rules`; all 32 rules (P1 needs 13, the rest are cheap to add now and section 28 asks for fixture tests on every rule); Scout, Lens and Doctor in the worker with `free_scan` and `full_scan` graphs; Bot Readability and Site Health; free scan page, API and live result page.

**Built**

- `packages/rules`: `extract.ts` (HTML to `PageCapture`), `robots.ts`, `sitemap.ts`, `patterns.ts` (private paths, placeholders, not found text, draft flags, sensitive entities), `stack.ts` (host, framework, CMS, database, builder, CDN with confidence), `engine.ts` (`runRules`, issue fingerprints), all 32 rule modules `src/rules/R001` to `R032` with failing and passing fixtures each, `fixtures/richkey.ts` (RichKey baseline reconstructed from Appendix A).
- Worker: `sense/http.ts` (1 request per second per host, redirect chains, refuses private paths), `sense/scout.ts` (robots, sitemaps, BFS, broken links, 404 probes, host variants, llms.txt), `sense/lens.ts` (raw fetch per bot user agent, Chromium render, image sizes, overlays, axe, LCP and CLS lab estimates, public JSON capture that skips user, lead and contact endpoints), `graphs/free-scan.ts` (Realtime Broadcast on `scan:<id>`), `graphs/full-scan.ts` (crawls, pages, snapshots in Storage, links, issues upserted by fingerprint with fixed and regressed states, site stack, baseline scores, Strategist top 10).
- Web: `/scan` form, `POST /api/scan` (URL guard incl. private network and DNS checks, 5 per IP hash per day, optional Turnstile), `/scan/[id]` live cards then results (scores with VERIFIED or ESTIMATED tags, bot view table, top 5 issues with evidence, honest AI block, CTA, lead capture), landing page with the URL input as the main call to action.

**Acceptance**

| Criterion                                                   | Result                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| RichKey fixtures reproduce the baseline                     | `packages/rules/src/richkey-baseline.test.ts`: raw home 191 words, rendered 846, Bot Readability about 22.6%, soft 404 detected (R002), `/admin/leads` flagged in the sitemap (R006, R031), `###PHONE###` found (R025), rendered H1 count 0 (R012), plus contradicting numbers (R019) and 21 of 25 public draft records (R032) |
| Scanning the test site produces a report in under 3 minutes | Blocked: the interior design test site URL is not provided yet (BLOCKERS). Measured instead: local fixture site full free scan in 17 to 23 s (integration test and e2e), and no request ever touched `/admin`                                                                                                                  |
| UI self check                                               | 9 screenshots, 0 problems, 0 warnings: [docs/screenshots/p1](docs/screenshots/p1)                                                                                                                                                                                                                                              |
