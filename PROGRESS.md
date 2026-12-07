# PROGRESS.md

Where the Autopilot Core build stands. Read this first when resuming. Spec: `AUTOPILOT_CORE_BUILD_SPEC.md`. Defaults chosen: `DECISIONS.md`. Missing keys: `BLOCKERS.md`.

## Status by phase

| Phase                                | Status                                                                            | How it was tested                                                                                                                                                                                                                                    | Screenshots                                |
| ------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| P0 Foundation                        | Done, deploy blocked (Vercel and Railway logins, see BLOCKERS 1 and 2)            | Unit tests, local integration tests (RLS isolation on all 47 tables, queue to worker to Realtime round trip, kill switch), Playwright e2e (sign in, onboarding, live floor), UI self check, remote smoke test against project `oldayrdkjefalcsqsjow` | [docs/screenshots/p0](docs/screenshots/p0) |
| P1 Free scan and sensing             | Done, test site run blocked (no test site URL yet, BLOCKERS)                      | 119 rule unit tests incl. the RichKey baseline acceptance test, worker integration tests (free scan and full scan of a local fixture site), e2e free scan, UI self check                                                                             | [docs/screenshots/p1](docs/screenshots/p1) |
| P2 Dashboard and Agent Floor         | Done                                                                              | UI self check on 14 routes x 3 widths (42 screenshots, 0 problems), Lighthouse accessibility 100 and performance 89 to 93 on Home, Agents, Issues, Approvals (quiet machine), interaction scripts per screen                                         | [docs/screenshots/p2](docs/screenshots/p2) |
| P3 GitHub + Vercel fix pipeline      | Done with mocks (GitHub App, Vercel and the real test site are BLOCKERS)          | `tests/integration/p3-pipeline.test.ts` on the local stand in test site: 5 Green fixes live through PRs, Judge stops a bad change, Sentinel rolls back a slow change; connector contract suite; fixer and Judge unit tests                           |                                            |
| P4 Search platforms                  | Done with mocks (Google service account, IndexNow key, Bing key are BLOCKERS)     | Search connector contract tests with faked Google and IndexNow HTTP; `p6-content` proves the after deploy order (sitemap resubmit, IndexNow, URL inspection stored); Radar T06 and T07 unit tests                                                    |                                            |
| P5 GEO engine                        | Done with mocks (AI assistant keys and SERP provider are BLOCKERS)                | `tests/integration/p5-oracle.test.ts`: panel built, every prompt asked 2 times, sources mapped, share of voice saved, every missed answer ticketed with a reason                                                                                     |                                            |
| P6 Database connector and content    | Done with mocks (Anthropic key for real writing, test site database are BLOCKERS) | `p6-database` (contract suite, least privilege role, cannot read leads, snapshots and rollback) and `p6-content` (post written, drafted, approved, published, Google and Bing told)                                                                  |                                            |
| P7 Remaining agents and capabilities | Done with mocks (Business Profile, DataForSEO, CRM, AI keys are BLOCKERS)         | 6 integration test files (33 tests) covering every trigger T01 to T14 and the C capabilities, agents unit tests                                                                                                                                      |                                            |
| P8 More connectors                   | Done with mocks (sandboxes per platform; real credentials are BLOCKERS)           | Shared connector contract suite against WordPress, Shopify, Webflow, Sanity, Contentful, Strapi 4 and 5 and Cloudflare edge sandboxes; no cloaking and kill switch tests                                                                             |                                            |
| P9 Productise                        | Done with mocks (Stripe, Resend, WhatsApp, GitHub App slug are BLOCKERS)          | `e2e/p9-onboarding.spec.ts` acceptance, `p9-safety-messaging`, billing and white label unit tests, UI self check on 14 routes x 3 widths (42 screenshots, 0 problems)                                                                                | [docs/screenshots/p9](docs/screenshots/p9) |

## Resume here

Next step: hosting is live (web on Vercel at https://website-autopilot-lilac.vercel.app, deploying from `main`; worker on Railway; Supabase Auth URLs set). Then, in BLOCKERS.md order: Anthropic key, Resend for login and report emails, then connect the first real website (GitHub App, Vercel token, Google service account, IndexNow key) and run the P3 acceptance on it. P10 (RichKey) is out of scope of this build. All migrations up to `20261128000013` are applied to the remote project.

Google: wired on Vercel and Railway (`GOOGLE_SERVICE_ACCOUNT_JSON`), waiting on Cornelian to add the service account email to Search Console, GA4 and Business Profile (message in `docs/cornelian-google-access.md`). Business Profile API approval is still pending, so Herald drafts for manual posting. Two Google APIs still need enabling in Cloud (see BLOCKERS.md). Key rotation is pending.

Last verified state (commit `b7c9a90`): GitHub Actions CI green on `main` (secret scan; typecheck, lint, unit tests, dashes, slop, contrast, seed; 14 integration files with 59 tests; 5 desktop e2e tests). Locally the same suites pass. The worker Docker image was not rebuilt locally this round (the machine's disk was full); Railway builds it from `apps/worker/Dockerfile`.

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

---

## P2 Dashboard and Agent Floor

**Built:** site shell (site switcher, live dot, autopilot toggle, kill switch with typed confirmation, Cmd K palette, notification bell, 11 item nav with approvals badge); Agent Floor (22 Realtime cards with full anatomy, blocked states naming the missing key, admin model and cost footer, pipeline strip with live counts and particles, handoff beam, agent drawer with timeline, sanitised tool calls, evidence thumbnails and pause switch); Home (7 score tiles with tickers, deltas vs baseline, trend lines, plain explanations, VERIFIED or ESTIMATED tags, honest empty states, "what changed this week", top 3 actions); Issue board (table and kanban, URL state filters, evidence preview, drawer, bulk actions with Undo); Approval queue (tier cards, before and after slider, diff viewer, J K A R E shortcuts, bulk approve Green in the trust month, Undo window); AI answers gallery (prompt by assistant grid, brand highlight, competitor underline, citation chips, sample answer tags, share of voice chart, source map treemap); Changes timeline and Mission view (12 step bug to live timeline, metrics deltas, Judge checks, Approve and Reject); Facts (editable registry, confirm toggles, conflicts); Content calendar; Connections (14 checklist cards with "Unlocks"); Reports; Settings (approval mode, tiers per rule, budget, auto merge, team with invites, kill switch, audit log in plain words).

**Database:** `20261128000001` (decide_approval, invites, rule overrides, pause), `20261128000005` (audit triggers for every dashboard change, member emails, facts.confirmed_at).

**Acceptance:** self check 42 screenshots at 390, 768 and 1440, 0 problems ([docs/screenshots/p2](docs/screenshots/p2)); axe 0 serious; slop lint 0 errors. Lighthouse (mobile, local production build): accessibility 100 on Home, Agents, Issues and Approvals; performance after tuning 93 Home, 89 and 91 Agents, 91 Issues, 92 Approvals on a quiet machine (the same build scored 60 to 88 under heavy local load, D52). Tuning: per request cached `requireSite` with one parallel round, `getClaims` in the proxy, client imports of `@autopilot/core` subpaths (no zod in the client), CSS handoff beam instead of `motion`, lazy drawers and dialogs, cards rendered once, memoised agent cards.

## P3 GitHub + Vercel and the fix pipeline

**Built:** `packages/connectors` GitHub App REST client (JWT, installation tokens, git data API commits, PRs, checks, revert), Vercel REST client, in memory GitHub and Vercel mocks that serve every deployment over HTTP, `GitHubVercelConnector` (branch `autopilot/<rule>-<slug>-<date>`, PR body from the spec template, preview wait, merge only when branch protection allows, instant rollback plus revert PR); fixers for Gatekeeper (robots.txt, 404 page, redirects), Cartographer (sitemap, llms.txt), Marker (Organization schema), Scribe (titles and descriptions), Lantern (alt text, H1), Sprinter (lazy loading); Judge (status, indexability, bot words, heading, canonical, problem library delta, robots, LCP, visual diff, brand guard); worker graphs `fix`, `publish`, `watch` (Sentinel, newest change on a page is judged first), `rollback`; approval requests by email with one click links (sent when keys exist).

**Acceptance:** `tests/integration/p3-pipeline.test.ts` passes on the local stand in test site (`tests/fixtures/test-site`): 5 Green fixes (R015, R006, R018, R014, R011) go live through pull requests after owner approval (strict month), a deliberately bad change (noindex) is stopped by the Judge, a change that slows the page after release is rolled back by Sentinel with the reason "largest content paint went from 0.0 s to 3.2 s". The real test site run waits for its GitHub repo, Vercel project and a GitHub App (BLOCKERS).

## P4 Search platforms

**Built:** Google service account auth (JWT bearer), `GscConnector` (daily searchAnalytics pull, sitemap resubmit, URL Inspection within a per deploy cap), `IndexNowConnector` (plus Bing query stats when a key exists), `Ga4Connector` with the AI assistants channel (C06), `afterDeploy` in publish (sitemap, IndexNow, inspections), Radar graph (daily pull, Search Rankings score, T06 clicks drop, T07 index drop), pg_cron schedules and one internal enqueue path.

**Acceptance:** after each deploy the sitemap is resubmitted, IndexNow pinged and URL inspections stored: proven in `p6-content.test.ts` with faked Google and IndexNow HTTP. GSC data shows on Home (Search Rankings) once Search Console is connected; with no service account the Radar card says "Connect Search Console".

## P5 GEO engine

**Built:** official assistant clients (OpenAI Responses with web search, Claude web search, Gemini grounding, Perplexity Sonar, Google AI Overviews through DataForSEO), answer analysis (mention, position, competitors, citations, sentiment, wrong facts vs confirmed facts), prompt panel builder from niche templates plus Search Console queries, `oracle_panel` graph (panel x assistants x runs, source map by kind, share of voice and citation share, T09 change events), Strategist tickets with reasons (R022 no page, R024 competitors cited, R021 no third party proof, R017 no fact block, R023 wrong facts), weekly schedule. Sample answers (ORACLE_MOCK) are stored with is_mock and never ticketed or scored.

**Acceptance:** `p5-oracle.test.ts` passes: the weekly panel runs on the site and every missed answer becomes a ticket with a reason.

## P6 Database connector and content

**Built:** table classifier (names only), least privilege role SQL generator, `DatabaseConnector` (confirmed content tables only, snapshot then draft rows, publish flag plus deploy hook, rollback that unpublishes and restores, never deletes), worker `content` graph (C01 topics from Search Console and AI gaps, Scribe writing with confirmed facts only, BlogPosting schema, C04 image optimisation to WebP with sharp, copy checks, draft row, approval, publish, Google and Bing told), database sandbox site (`scripts/db-site.ts`).

**Acceptance:** `p6-content.test.ts` passes: one blog post is written, drafted into the site's database, approved, published, and Google and Bing are told. C03 (internal links) is delivered in P7 as a Cartographer fixer.

## P7 Remaining agents and capabilities

**Built (triggers):** webhook routes `apps/web/app/api/webhooks/{github,vercel,database,crm,vercel-logs}` (signature checks, per site URL tokens stored as hashes, dedupe by delivery id), T01 client deploy rescan, T05 removed pages to R003 and a Gatekeeper redirect fix, T02 and C11 SEO guard on client pull requests (one plain comment plus a check run), T03 new database row to Architect, T08 speed regression, T10 competitor sitemaps to Scribe ideas, T11 platform update watch, T13 uptime and certificate checks with rollback of a deploy that took the site down, T14 weekly report with one masked delivery per approver, C05 crawler log drain (atomic `add_bot_visits`).

**Built (builders):** Architect C02 entity pages with thin and near copy guards (R007), R028 legal pages, Renderer R001 prerender of script written text, Polyglot R010 hreflang and C15 translation sync, Cartographer C03 related links (R008), Gatekeeper C12 outbound link repair with the Wayback copy (Scout now checks up to 30 links to other sites in a full scan, only 404 and 410 count), Scribe C16 title experiments.

**Built (growth):** Ledger fact extraction and conflicts (R019, R020, queued after every full scan) and T04 fact sync through a PR, Herald review replies, mentions and link requests (T12, C08), review requests after a closed deal (C09), Business Profile posts (C10), GA4 AI assistants channel (C06), lead attribution (C07), cross client learning with Thompson sampling (C13), brand voice memory (C14, now applied in the fix and content pipelines).

**Acceptance:** `p7-triggers` 10 of 10, `p7-triggers-deploy` 6 of 6, `p7-builders` 9 of 9, `p7-growth-ledger` 3 of 3, `p7-growth-herald` 4 of 4, `p7-growth-learning` 1 of 1, plus unit tests in `packages/agents/src/{build,grow}`. Every trigger in section 11 has an integration test. Real platform runs (Business Profile, DataForSEO, client CRM) wait for keys (BLOCKERS 7, 18).

## P8 More connectors

**Built:** `packages/connectors/src/wordpress` (REST with application passwords, drafts and revisions, helper plugin `wordpress/plugin/autopilot-helper.php` for robots, llms.txt and head tags), `shopify` (Admin GraphQL, SEO fields, theme files on an unpublished theme copy), `webflow` (Data API v2, staged items, per item publish), `headless/{sanity,contentful,strapi}` (drafts, version checks, rebuild hook, Strapi 4 and 5), `edge` (Cloudflare Worker for locked builders: robots, llms.txt, sitemap, redirects, head injections, prerender snapshots, versions with previews, instant rollback, kill switch that removes the route). Each has a local sandbox that emulates the documented API and serves the public site. Worker picks the connector by fix mode (`ship/cms-platform.ts`, `ship/edge-platform.ts`); the kill switch queues a safety job that turns the edge layer off.

**Acceptance:** the shared connector contract suite (preview, publish, rollback, health) passes against every sandbox; edge tests prove identical HTML for every user agent (no cloaking), private paths refused and byte exact origin pass through after `disable()`. Connectors package: 91 unit and contract tests. Real platforms wait for client credentials (BLOCKERS 16, 17).

## P9 Productise

**Built:** 8 step onboarding wizard (`/onboarding`, `/onboarding/[org]/[siteId]/[step]`, resumable, keys in Vault only, GitHub App install with signed state, database table map with grant SQL), billing page with Stripe Checkout and portal plus signed webhook (placeholder prices "Prices to be confirmed"), white label (agency plan, contrast checked accent, logo, domain), one click approval page `/approve/[token]` (hashed tokens, opening the page changes nothing), weekly reports and approvals by email (Resend) and WhatsApp (Meta Cloud API) with masked contacts, kill switch that pauses everything but safety rollbacks and turns the edge layer off, "Undo last 24 hours".

**Acceptance:** `e2e/p9-onboarding.spec.ts` (a new user starts with only a URL, sees the free scan, skips or connects keys, confirms facts, sees the baseline and turns autopilot on without help), `p9-safety-messaging` 3 of 3 (kill switch, undo, delivery with approval links), billing and white label unit tests (23), Stripe webhook and approve link verified against the local stack. Real billing and messaging wait for keys (BLOCKERS 12 to 15).

## P10 Design Studio

**Spec:** `docs/design-studio/DESIGN_STUDIO.md` is the single source of truth, and `AGENTS.md` rule 11 points at it.

**Built (Design Brain):** `packages/design-brain` with versioned seed files under `data/` and migration `20261207000003_design_brain.sql`. Seeded and live: 18 industries, 16 page types, 24 section types, 8 design directions each carrying its own banned list of machine made giveaways, 64 patterns (45 approved by the test lab, 15 candidates, 4 parked on licence grounds) and 198 page blueprints (90 approved across the 6 industries seeded in full, 108 drafts awaiting approval). The database refuses a pattern whose licence we may not ship, refuses to park one without a reason, and refuses to install anything marked inspiration only. `getDesignContext(siteId, pageType)` returns one object for a prompt, split into a cacheable static part and the small per client part.

**Built (skills):** six vendored with their LICENSE and a pinned commit: Taste Skill, Hallmark, Impeccable, Vercel Web Interface Guidelines, Awesome DESIGN.md, Emil Kowalski skills. `packages/design-brain/skills/README.md` records which agent uses which, and that our design directions win when two skills disagree. React Bits, Aceternity UI, 21st.dev and MotionSites are inspiration only, each with its reason recorded in the database.

**Built (agents):** `apps/worker/src/graphs/design`: Muse (reads the brand off the live site), Wayfinder (UX audit on 390, 768 and 1440), Composer and Animator (three options per page from the blueprint), Critic (scores and rejects before a client sees anything), Guard (speed, bot readability, accessibility, flashing, logo, licence), Curator and the test lab (proves a pattern before it is offered, parks it with the reason when it fails, stops at 6 GB of memory rather than being killed). Seven agents added to the registry under a new Design layer.

**Built (client):** Design tab per site behind `sites.features.design`, brief chat, brand kit approval, recommendations with Pick, Mix and Not quite, and a showcase page that says "Not measured yet" rather than inventing a number. Design popups open the Design tab.

**Cost:** `DESIGN_DAILY_CAP_USD`, default 3, counted per site per day across design jobs only, on top of the site's daily budget.

**Proved on Cornelian:** brand kit drafted from the live site (real palette and fonts, $0.0104), UX audit found 11 real issues, 7 of them important, across three pages at no model cost, 45 patterns approved by the test lab.
