# Worker image: Node, Playwright with Chromium, git, lychee. Build from the repo root:
#   docker build -f apps/worker/Dockerfile -t autopilot-worker .
FROM mcr.microsoft.com/playwright:v1.65.1-noble

ARG LYCHEE_VERSION=0.20.1
RUN apt-get update \
  && apt-get install -y --no-install-recommends git curl ca-certificates poppler-utils \
  && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL "https://github.com/lycheeverse/lychee/releases/download/lychee-v${LYCHEE_VERSION}/lychee-x86_64-unknown-linux-gnu.tar.gz" \
     | tar -xz -C /usr/local/bin lychee || echo "lychee download skipped; the in house link checker is used"

RUN npm install -g pnpm@12.23.0
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/worker ./apps/worker
RUN pnpm install --frozen-lockfile --filter @autopilot/worker...

ENV NODE_ENV=production PORT=8080
EXPOSE 8080
USER pwuser
CMD ["pnpm", "--filter", "@autopilot/worker", "start"]
