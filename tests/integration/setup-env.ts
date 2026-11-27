import { useLocalSupabaseEnv } from "../../scripts/lib/local-env";

// Integration tests only ever talk to the LOCAL stack.
useLocalSupabaseEnv();
process.env.DEMO_STEP_MS = "20";
process.env.LLM_MOCK = "1";
