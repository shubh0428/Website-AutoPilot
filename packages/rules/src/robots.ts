// robots.txt parsing and matching (Google's rules: longest match wins, Allow wins ties).
export interface RobotsGroup {
  agents: string[]; // lower case tokens
  rules: { allow: boolean; path: string }[];
}

export interface Robots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

export function parseRobots(body: string): Robots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key === "sitemap") sitemaps.push(value);
    else if ((key === "allow" || key === "disallow") && current) {
      if (key === "disallow" && value === "") continue; // empty Disallow allows everything
      current.rules.push({ allow: key === "allow", path: value });
    }
  }
  return { groups, sitemaps };
}

function groupFor(robots: Robots, token: string): RobotsGroup | null {
  const t = token.toLowerCase();
  const exact = robots.groups.filter((g) => g.agents.includes(t));
  if (exact.length) return { agents: [t], rules: exact.flatMap((g) => g.rules) };
  const star = robots.groups.filter((g) => g.agents.includes("*"));
  if (star.length) return { agents: ["*"], rules: star.flatMap((g) => g.rules) };
  return null;
}

function matches(pattern: string, path: string): number {
  // Returns the match length, or -1. Supports * and $ like Google.
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp(
    `^${body.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}${anchored ? "$" : ""}`,
  );
  return re.test(path) ? pattern.length : -1;
}

/** True when the bot named by its robots token may fetch the path. */
export function isAllowed(robots: Robots, token: string, path: string): boolean {
  const g = groupFor(robots, token);
  if (!g) return true;
  let best = -1;
  let allowed = true;
  for (const r of g.rules) {
    const len = matches(r.path, path);
    if (len < 0) continue;
    if (len > best || (len === best && r.allow)) {
      best = len;
      allowed = r.allow;
    }
  }
  return allowed;
}

/** Whether the bot is named in its own group (spec R004: "or not named"). */
export function isNamed(robots: Robots, token: string): boolean {
  return robots.groups.some((g) => g.agents.includes(token.toLowerCase()));
}
