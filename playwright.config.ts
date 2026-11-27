// End to end tests run the web app and the worker against the LOCAL Supabase stack.
import { defineConfig, devices } from "@playwright/test";
import { localSupabase } from "./scripts/lib/local-env";

const l = localSupabase();
const PORT = Number(process.env.E2E_PORT ?? 3100);
const base = `http://localhost:${PORT}`;
const env = {
  NEXT_PUBLIC_SUPABASE_URL: l.apiUrl,
  SUPABASE_URL: l.apiUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: l.anonKey,
  SUPABASE_SERVICE_ROLE_KEY: l.serviceRoleKey,
  APP_URL: base,
  LLM_MOCK: "1",
  ORACLE_MOCK: "1",
  MESSAGING_MOCK: "1",
  DEMO_STEP_MS: "500",
  WORKER_POLL_MS: "300",
  PORT: "8181",
  ALLOW_LOCAL_SCANS: "1",
};

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: base, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: process.env.E2E_DEV
        ? `pnpm --filter @autopilot/web exec next dev -p ${PORT}`
        : `pnpm --filter @autopilot/web build && pnpm --filter @autopilot/web exec next start -p ${PORT}`,
      url: `${base}/sign-in`,
      timeout: 240_000,
      reuseExistingServer: !process.env.CI,
      env,
    },
    {
      command: "pnpm --filter @autopilot/worker start",
      url: "http://localhost:8181/health",
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
      env,
    },
  ],
});
