# Test site (spec section 26)

The interior design website we fully control. Fill in the blanks once the owner shares them (no secrets here; keys go to `.env.local`, Vercel and Railway settings or Vault through the Connections screen).

| Item                                           | Value                                           |
| ---------------------------------------------- | ----------------------------------------------- |
| Live URL                                       | not provided yet                                |
| GitHub repository (owner/name)                 | not provided yet                                |
| Production branch                              | not provided yet                                |
| Vercel project id and team                     | not provided yet                                |
| Framework                                      | detected by the free scan once the URL is known |
| Search Console property (Domain or URL prefix) | not provided yet                                |
| City for the prompt panel                      | not provided yet                                |

## Steps once the details arrive

1. Turn on branch protection on the production branch: required checks and at least one review, before installing the GitHub App.
2. Install the GitHub App on this one repository only. Connect Vercel with a token scoped to this project.
3. Sign in to the dashboard, add the site with its URL (onboarding wizard), let the full scan run: the baseline scores and issue list are saved automatically (`scores_daily.is_baseline`).
4. Keep approval mode `strict` (the default for month one): every change, Green included, waits for the owner's click.
5. P3 scenario on the real site: approve 5 Green fixes; check the Judge stops a deliberately bad change (the local version of this scenario is `tests/integration/p3-pipeline.test.ts`); watch Sentinel's 7 day checks.
6. The interior design prompt panel is seeded from `packages/core/src/niches.ts` (`interior_design`) with the brand, city and competitors filled in.
7. After 28 days, produce the before and after report from the stored baseline (Reports screen).

Until then the same flow runs end to end on the local stand in: `tests/fixtures/test-site` served by the mock GitHub and Vercel platform.
