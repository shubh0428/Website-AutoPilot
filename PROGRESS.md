# PROGRESS.md

Where the Autopilot Core build stands. Read this first when resuming. Spec: `AUTOPILOT_CORE_BUILD_SPEC.md`. Defaults chosen: `DECISIONS.md`. Missing keys: `BLOCKERS.md`.

## Status by phase

| Phase                                | Status                                                                 | How it was tested                                                                                                                                                                                                                                    | Screenshots                                |
| ------------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| P0 Foundation                        | Done, deploy blocked (Vercel and Railway logins, see BLOCKERS 1 and 2) | Unit tests, local integration tests (RLS isolation on all 47 tables, queue to worker to Realtime round trip, kill switch), Playwright e2e (sign in, onboarding, live floor), UI self check, remote smoke test against project `oldayrdkjefalcsqsjow` | [docs/screenshots/p0](docs/screenshots/p0) |
| P1 Free scan and sensing             | Next                                                                   |                                                                                                                                                                                                                                                      |                                            |
| P2 Dashboard and Agent Floor         | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P3 GitHub + Vercel fix pipeline      | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P4 Search platforms                  | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P5 GEO engine                        | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P6 Database connector and content    | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P7 Remaining agents and capabilities | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P8 More connectors                   | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |
| P9 Productise                        | Not started                                                            |                                                                                                                                                                                                                                                      |                                            |

## Resume here

Next step: **P1 Free scan and sensing** (section 25). Plan below.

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
