// Worker configuration. Secrets are read here only and never logged or sent to an LLM.
function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const flag = (name: string) => ["1", "true", "yes"].includes((process.env[name] ?? "").toLowerCase());

export const env = {
  get supabaseUrl() {
    return process.env.SUPABASE_URL ?? req("NEXT_PUBLIC_SUPABASE_URL");
  },
  get serviceRoleKey() {
    return req("SUPABASE_SERVICE_ROLE_KEY");
  },
  pollMs: Number(process.env.WORKER_POLL_MS ?? 1000),
  dailyBudgetDefault: Number(process.env.DAILY_BUDGET_USD_DEFAULT ?? 5),
  /** A ceiling on design work per site per day, on top of the site's own daily budget. */
  designDailyCap: Number(process.env.DESIGN_DAILY_CAP_USD ?? 3),
  models: {
    strong: process.env.MODEL_STRONG ?? "claude-opus-5-5",
    mid: process.env.MODEL_MID ?? "claude-sonnet-5-5",
    fast: process.env.MODEL_FAST ?? "claude-haiku-5-5",
  },
  /** The mock LLM is used when there is no key or LLM_MOCK is set. */
  get llmMock() {
    return flag("LLM_MOCK") || !process.env.ANTHROPIC_API_KEY;
  },
  /** Demo pacing: the demo graph sleeps between steps so the cards visibly move. */
  demoStepMs: Number(process.env.DEMO_STEP_MS ?? 900),
};

export { flag };
