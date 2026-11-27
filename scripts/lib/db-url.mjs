// Prints a usable remote DB URL from .env.local to stdout for piping into commands (never echo it).
// Fixes two common copy mistakes: the template brackets around the password and an unencoded "@".
// Refuses anything that is not the Autopilot Core project.
import { readFileSync } from "node:fs";
const TARGET = "oldayrdkjefalcsqsjow";
const lines = readFileSync(".env.local", "utf8")
  .split("\n")
  .filter((l) => l.startsWith("SUPABASE_DB_URL="));
const raw = lines
  .map((l) =>
    l
      .slice("SUPABASE_DB_URL=".length)
      .trim()
      .replace(/^["']|["']$/g, ""),
  )
  .find((v) => /^postgres(ql)?:\/\//.test(v));
if (!raw) throw new Error("No postgres URL in .env.local");
const m = raw.match(/^(postgres(?:ql)?):\/\/([^:]+):(.*)@([^@]+)$/);
if (!m) throw new Error("Unparsable DB URL");
let pw = m[3];
if (/^\[.*\]$/.test(pw)) pw = pw.slice(1, -1);
if (!/%[0-9A-F]{2}/i.test(pw)) pw = encodeURIComponent(pw);
const url = `${m[1]}://${m[2]}:${pw}@${m[4]}`;
if (!url.includes(TARGET)) throw new Error("STOP: DB URL is not the Autopilot Core project");
process.stdout.write(url);
