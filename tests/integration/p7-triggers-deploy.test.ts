// P7 triggers on the mock platform (mock GitHub + mock Vercel serving tests/fixtures/test-site):
// T01 the client's own deploy re-scans the site and T05 turns each removed page into a redirect fix;
// T02 and C11 the pre merge SEO guard comments on a harmful pull request and passes a harmless one.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MockGitHub } from "@autopilot/connectors";
import { closeMockPlatforms, mockPlatform, type SitePlatform } from "../../apps/worker/src/ship/platform";
import { CHECK_NAME } from "../../apps/worker/src/graphs/triggers/pr-guard";
import {
  handleGithubWebhook,
  handleVercelWebhook,
  signGithub,
  signVercel,
} from "../../apps/web/lib/webhooks";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

const PORT = 4720;
const SECRET = "github-test-secret";
const OWNER = "test-site";
const REPO = `interior-design-${Math.random().toString(36).slice(2, 8)}`; // unique, so no other test site maps to it
let A: TestTenant;
let origin: string;
let platform: SitePlatform & { mockGitHub: MockGitHub };

function githubRequest(event: string, payload: unknown, secret = SECRET) {
  const body = JSON.stringify(payload);
  return new Request("http://localhost/api/webhooks/github", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      "x-github-delivery": crypto.randomUUID(),
      "x-hub-signature-256": signGithub(body, secret),
    },
  });
}

const repository = { name: REPO, default_branch: "main", owner: { login: OWNER } };

/** The client's developer changes files on a branch; returns the branch and its head commit. */
async function branchWith(name: string, changes: { path: string; content: string | null }[]) {
  const gh = platform.mockGitHub;
  const ref = platform.repo;
  await gh.createBranch(ref, name, await gh.branchSha(ref, "main"));
  const sha = await gh.commitFiles(ref, name, `Change on ${name}`, changes);
  return { name, sha };
}

async function until(check: () => Promise<boolean>, what: string, ms = 15_000) {
  const end = Date.now() + ms;
  // Polls a local HTTP server that switches deployments asynchronously; there is no event to await.
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

beforeAll(async () => {
  process.env.GITHUB_MOCK = "1";
  process.env.VERCEL_MOCK = "1";
  process.env.MOCK_VERCEL_PORT = String(PORT);
  process.env.T05_WAIT_S = "0";
  A = await makeTenant("triggers");
  platform = await mockPlatform(A.siteId);
  origin = platform.productionUrl;
  await admin()
    .from("sites")
    .update({ url: `${origin}/`, domain: new URL(origin).host })
    .eq("id", A.siteId);
  await admin()
    .from("connections")
    .insert([
      {
        site_id: A.siteId,
        type: "github",
        status: "connected",
        meta: { owner: OWNER, repo: REPO, installation_id: 1 },
      },
      { site_id: A.siteId, type: "vercel", status: "connected", meta: { project_id: `prj_${A.siteId}` } },
    ]);
  await admin().rpc("request_job", { _site: A.siteId, _job_type: "full_scan", _input: { maxPages: 20 } });
  await drainFor(A.siteId, ["scan"]);
}, 240_000);

afterAll(async () => {
  await closeMockPlatforms();
});

describe("webhook signatures", () => {
  it("refuses a bad signature and ignores events it does not use", async () => {
    expect(
      (
        await handleGithubWebhook(
          admin(),
          githubRequest("push", { ref: "refs/heads/main", after: "abc", repository }, "wrong"),
          SECRET,
        )
      ).status,
    ).toBe(401);
    const ping = await handleGithubWebhook(admin(), githubRequest("ping", { repository }), SECRET);
    expect(ping.status).toBe(200);
    const feature = await handleGithubWebhook(
      admin(),
      githubRequest("push", {
        ref: "refs/heads/feature",
        after: "abc",
        repository,
        sender: { type: "User" },
      }),
      SECRET,
    );
    expect(feature.status).toBe(200);
    const body = JSON.stringify({
      type: "deployment.succeeded",
      payload: { target: "preview", project: { id: `prj_${A.siteId}` }, deployment: { id: "dpl_1" } },
    });
    const req = (sig: string) =>
      new Request("http://localhost/api/webhooks/vercel", {
        method: "POST",
        body,
        headers: { "x-vercel-signature": sig },
      });
    expect((await handleVercelWebhook(admin(), req("bad"), "vsecret")).status).toBe(401);
    expect((await handleVercelWebhook(admin(), req(signVercel(body, "vsecret")), "vsecret")).status).toBe(
      200,
    );
  });
});

describe("T01 and T05: the client's own deploy", () => {
  it("re-scans after a push to main and drafts a redirect for the page the deploy removed", async () => {
    const removedUrl = `${origin}/blog/calm-living-room`;
    const { data: before } = await admin()
      .from("pages")
      .select("status_code")
      .eq("site_id", A.siteId)
      .eq("url", removedUrl)
      .single();
    expect(before!.status_code).toBe(200);

    const b = await branchWith("feature/drop-old-post", [
      { path: "blog/calm-living-room.html", content: null },
    ]);
    const pr = await platform.github.openPullRequest(platform.repo, {
      title: "Drop old post",
      body: "",
      head: b.name,
      base: "main",
    });
    const { sha } = await platform.github.merge(platform.repo, pr.number);
    await until(async () => (await fetch(removedUrl)).status === 404, "production to drop the page");

    const res = await handleGithubWebhook(
      admin(),
      githubRequest("push", {
        ref: "refs/heads/main",
        after: sha,
        repository,
        sender: { type: "User" },
        head_commit: { message: "Merge pull request #1 from client/feature" },
      }),
      SECRET,
    );
    expect(res.status).toBe(202);
    const { data: ev } = await admin()
      .from("events")
      .select("id, source, type, payload")
      .eq("site_id", A.siteId)
      .eq("type", "client_deploy");
    expect(ev).toHaveLength(1);
    expect(ev![0]).toMatchObject({ source: "github", payload: { sha } });
    const { data: scan } = await admin()
      .from("agent_runs")
      .select("input")
      .eq("site_id", A.siteId)
      .eq("idempotency_key", `t01-scan-${sha}`)
      .single();
    expect(scan!.input).toMatchObject({ reason: "client_deploy", incremental: true });

    // The same deploy reported again by Vercel does not start a second scan.
    const vbody = JSON.stringify({
      id: "evt_1",
      type: "deployment.succeeded",
      payload: {
        target: "production",
        project: { id: `prj_${A.siteId}` },
        deployment: { id: "dpl_client", meta: { githubCommitSha: sha } },
      },
    });
    const vres = await handleVercelWebhook(
      admin(),
      new Request("http://localhost/api/webhooks/vercel", {
        method: "POST",
        body: vbody,
        headers: { "x-vercel-signature": signVercel(vbody, "vsecret") },
      }),
      "vsecret",
    );
    expect(vres.status).toBe(202);
    const { count: scans } = await admin()
      .from("agent_runs")
      .select("id", { count: "exact", head: true })
      .eq("site_id", A.siteId)
      .eq("job_type", "full_scan")
      .eq("input->>reason", "client_deploy");
    expect(scans).toBe(1);

    await drainFor(A.siteId, ["scan", "webhook"]);
    const { data: check } = await admin()
      .from("agent_runs")
      .select("output, status")
      .eq("site_id", A.siteId)
      .eq("job_type", "webhook")
      .eq("status", "succeeded")
      .not("output->removed", "is", null)
      .single();
    expect(check!.output.removed).toEqual([removedUrl]);

    const { data: issue } = await admin()
      .from("issues")
      .select("id, rule_id, owner_agent, evidence, status")
      .eq("site_id", A.siteId)
      .eq("rule_id", "R003")
      .eq("evidence->>trigger", "T05")
      .single();
    expect(issue).toMatchObject({
      owner_agent: "Gatekeeper",
      status: "open",
      evidence: { urls: [removedUrl] },
    });
    const { data: removedEv } = await admin()
      .from("events")
      .select("payload")
      .eq("site_id", A.siteId)
      .eq("type", "page_removed");
    expect(removedEv![0]!.payload).toMatchObject({ url: removedUrl, issue_id: issue!.id });
    const { data: fixRun } = await admin()
      .from("agent_runs")
      .select("input")
      .eq("site_id", A.siteId)
      .eq("idempotency_key", `t05-fix-${issue!.id}`)
      .single();
    expect(fixRun!.input).toMatchObject({ issue_id: issue!.id, trigger: "T05" });

    await drainFor(A.siteId, ["fix"]);
    const { data: fix } = await admin()
      .from("fixes")
      .select("status, agent, payload, judge_report")
      .eq("issue_id", issue!.id)
      .single();
    expect(fix!.agent).toBe("Gatekeeper");
    expect(fix!.payload.files).toEqual(["vercel.json"]);
    expect(fix!.status, JSON.stringify(fix!.judge_report?.summaryPlain)).toBe("awaiting_approval");
    const branch = (await platform.github.getPullRequest(platform.repo, Number(fix!.payload.draftRef))).head;
    const cfg = JSON.parse((await platform.github.readFile(platform.repo, "vercel.json", branch))!);
    expect(cfg.redirects).toEqual([
      expect.objectContaining({ source: "/blog/calm-living-room", permanent: true }),
    ]);
  }, 300_000);
});

describe("T02 and C11: pre merge SEO guard", () => {
  async function openAndGuard(name: string, changes: { path: string; content: string | null }[]) {
    const b = await branchWith(name, changes);
    const pr = await platform.github.openPullRequest(platform.repo, {
      title: name,
      body: "",
      head: b.name,
      base: "main",
    });
    const res = await handleGithubWebhook(
      admin(),
      githubRequest("pull_request", {
        action: "opened",
        number: pr.number,
        pull_request: { number: pr.number, head: { ref: b.name, sha: b.sha }, base: { ref: "main" } },
        repository,
      }),
      SECRET,
    );
    expect(res.status).toBe(202);
    await drainFor(A.siteId, ["webhook"]);
    const { data: run } = await admin()
      .from("agent_runs")
      .select("status, output, error_plain")
      .eq("site_id", A.siteId)
      .eq("idempotency_key", `pr-guard-${pr.number}-${b.sha}`)
      .single();
    expect(run!.status, run!.error_plain ?? "").toBe("succeeded");
    return { pr, sha: b.sha, output: run!.output as { conclusion: string; paths: string[] } };
  }

  it("ignores Autopilot's own pull requests", async () => {
    const res = await handleGithubWebhook(
      admin(),
      githubRequest("pull_request", {
        action: "opened",
        number: 99,
        pull_request: {
          number: 99,
          head: { ref: "autopilot/r011-titles-20261128", sha: "x" },
          base: { ref: "main" },
        },
        repository,
      }),
      SECRET,
    );
    expect(res.status).toBe(200);
  });

  it("comments on a pull request that adds noindex and fails its check", async () => {
    const index = (await platform.github.readFile(platform.repo, "index.html", "main"))!;
    const { pr, sha, output } = await openAndGuard("feature/new-hero", [
      {
        path: "index.html",
        content: index.replace(/<head>/i, '<head>\n<meta name="robots" content="noindex">'),
      },
    ]);
    expect(output.conclusion).toBe("failure");
    expect(output.paths).toEqual(["/"]);
    const comments = platform.mockGitHub.comments.filter((c) => c.pr === pr.number);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toMatch(/hide this page from Google \(noindex\)/);
    const run = platform.mockGitHub.checkRuns.find((c) => c.sha === sha && c.name === CHECK_NAME);
    expect(run?.conclusion).toBe("failure");
    const { data: ev } = await admin()
      .from("events")
      .select("type, payload")
      .eq("site_id", A.siteId)
      .eq("type", "pull_request")
      .eq("payload->>pr_number", String(pr.number));
    expect(ev).toHaveLength(1);
  }, 120_000);

  it("flags a deleted page without a redirect", async () => {
    const { pr, sha, output } = await openAndGuard("feature/drop-services", [
      { path: "services.html", content: null },
    ]);
    expect(output.conclusion).toBe("failure");
    expect(platform.mockGitHub.comments.find((c) => c.pr === pr.number)?.body).toMatch(
      /\/services is deleted and nothing redirects it/,
    );
    expect(platform.mockGitHub.checkRuns.find((c) => c.sha === sha)?.conclusion).toBe("failure");
  }, 120_000);

  it("passes a harmless pull request with a success check and no comment", async () => {
    const about = (await platform.github.readFile(platform.repo, "about.html", "main"))!;
    const { pr, sha, output } = await openAndGuard("feature/about-copy", [
      { path: "about.html", content: about.replace(/<\/p>/i, " We also design small offices.</p>") },
    ]);
    expect(output.conclusion).toBe("success");
    expect(output.paths).toEqual(["/", "/about"]);
    expect(platform.mockGitHub.comments.filter((c) => c.pr === pr.number)).toHaveLength(0);
    expect(
      platform.mockGitHub.checkRuns.find((c) => c.sha === sha && c.name === CHECK_NAME)?.conclusion,
    ).toBe("success");
  }, 120_000);
});
