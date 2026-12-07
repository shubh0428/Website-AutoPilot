// Puts the seed files into the database. Run with: pnpm --filter @autopilot/design-brain seed
import { createClient } from "@supabase/supabase-js";
import { loadSeed, seedDesignBrain, validateSeed } from "./seed.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");

const seed = await loadSeed();
const problems = validateSeed(seed);
if (problems.length > 0) {
  console.error(`the seed is not valid, nothing was written:\n${problems.join("\n")}`);
  process.exit(1);
}
const counts = await seedDesignBrain(createClient(url, key, { auth: { persistSession: false } }), seed);
console.info("design brain seeded:", counts);
