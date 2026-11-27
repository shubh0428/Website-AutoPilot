import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@autopilot/core", "@autopilot/ui", "@autopilot/rules", "@autopilot/agents"],
  poweredByHeader: false,
  // next dev would write apps/web/AGENTS.md (with em dashes); our rules live in the root AGENTS.md.
  agentRules: false,
  typedRoutes: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;
