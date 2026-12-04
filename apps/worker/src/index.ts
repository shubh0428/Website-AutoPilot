// Worker entry: polls every queue, runs jobs with bounded concurrency, serves a health check.
import { createServer } from "node:http";
import { QUEUES, type QueueName } from "@autopilot/core";
import { processRecord, readOne } from "./runtime/consumer";
import { shutdownBrowser } from "./sense/lens";
import { mockPlatform } from "./ship/platform";
import { log } from "./runtime/log";
import { sleep } from "./runtime/sleep";
import { env } from "./env";
import "./graphs";

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 3);
let running = 0;
let stopping = false;

async function tick(): Promise<boolean> {
  let started = false;
  for (const queue of QUEUES as readonly QueueName[]) {
    if (running >= CONCURRENCY || stopping) break;
    const rec = await readOne(queue);
    if (!rec) continue;
    started = true;
    running++;
    processRecord(queue, rec)
      .catch((e: Error) => log.error("unhandled job error", { queue, error: e.message }))
      .finally(() => running--);
  }
  return started;
}

async function main() {
  const port = Number(process.env.PORT ?? 8080);
  createServer((req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, running }));
  }).listen(port);
  log.info("worker started", { concurrency: CONCURRENCY, llmMock: env.llmMock, port });

  // Local demo: bring the mock GitHub and Vercel site up at once, so its production address answers
  // before the first scan (scripts/demo-up.sh sets this).
  if (process.env.DEMO_MOCK_SITE_ID) {
    const p = await mockPlatform(process.env.DEMO_MOCK_SITE_ID);
    log.info("demo mock site ready", { productionUrl: p.productionUrl });
  }
  const shutdown = () => {
    stopping = true;
    log.info("worker stopping");
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  while (!stopping) {
    try {
      const busy = await tick();
      if (!busy) await sleep(env.pollMs);
    } catch (e) {
      log.error("poll failed", { error: (e as Error).message });
      await sleep(env.pollMs * 5);
    }
  }
  while (running > 0) await sleep(200);
  await shutdownBrowser();
  process.exit(0);
}

void main();
