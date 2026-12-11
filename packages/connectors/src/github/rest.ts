// GitHub REST client authenticated as a GitHub App installation (spec section 10).
// Permissions: contents write, pull_requests write, checks write, metadata read, deployments read, statuses read.
import { createSign } from "node:crypto";
import type { CheckSummary, FileChange, GitHubApi, PullRequest, RepoRef } from "./types";

const API = "https://api.github.com";

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** App JWT (RS256), valid 9 minutes, backdated 60 s for clock drift. */
export function appJwt(appId: string, privateKeyPem: string, now = Math.floor(Date.now() / 1000)): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${base64url(signer.sign(privateKeyPem.replace(/\\n/g, "\n")))}`;
}

export interface GitHubAppCredentials {
  appId: string;
  privateKey: string;
  installationId: string;
}

interface PrJson {
  number: number;
  html_url: string;
  title: string;
  body: string | null;
  head: { ref: string; sha: string };
  base: { ref: string };
  state: "open" | "closed";
  merged: boolean;
  merge_commit_sha: string | null;
  mergeable_state?: string;
}

export class GitHubRest implements GitHubApi {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly creds: GitHubAppCredentials) {}

  private async installationToken(): Promise<string> {
    if (this.token && this.token.expiresAt - Date.now() > 60_000) return this.token.value;
    const res = await fetch(`${API}/app/installations/${this.creds.installationId}/access_tokens`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${appJwt(this.creds.appId, this.creds.privateKey)}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
    });
    if (!res.ok) throw new Error(`GitHub App token request failed with status ${res.status}`);
    const j = (await res.json()) as { token: string; expires_at: string };
    this.token = { value: j.token, expiresAt: new Date(j.expires_at).getTime() };
    return j.token;
  }

  /** Short lived token for git clone in the coding workspace. Never logged. */
  async cloneToken(): Promise<string> {
    return this.installationToken();
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await this.installationToken()}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404)
      throw Object.assign(new Error(`GitHub ${method} ${path}: not found`), { status: 404 });
    if (!res.ok)
      throw Object.assign(new Error(`GitHub ${method} ${path} failed with status ${res.status}`), {
        status: res.status,
      });
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  private r(ref: RepoRef) {
    return `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
  }

  private toPr(j: PrJson): PullRequest {
    return {
      number: j.number,
      url: j.html_url,
      title: j.title,
      body: j.body ?? "",
      head: j.head.ref,
      base: j.base.ref,
      headSha: j.head.sha,
      state: j.state,
      merged: j.merged,
      mergeSha: j.merge_commit_sha ?? undefined,
    };
  }

  async defaultBranch(ref: RepoRef) {
    return (await this.call<{ default_branch: string }>("GET", this.r(ref))).default_branch;
  }
  async branchSha(ref: RepoRef, branch: string) {
    return (
      await this.call<{ object: { sha: string } }>(
        "GET",
        `${this.r(ref)}/git/ref/heads/${encodeURIComponent(branch)}`,
      )
    ).object.sha;
  }
  async createBranch(ref: RepoRef, branch: string, fromSha: string) {
    await this.call("POST", `${this.r(ref)}/git/refs`, { ref: `refs/heads/${branch}`, sha: fromSha });
  }
  async readFile(ref: RepoRef, path: string, branch: string) {
    try {
      const j = await this.call<{ content?: string; encoding?: string }>(
        "GET",
        `${this.r(ref)}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(branch)}`,
      );
      return j.content ? Buffer.from(j.content, "base64").toString("utf8") : null;
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }
  async listFiles(ref: RepoRef, branch: string) {
    const sha = await this.branchSha(ref, branch);
    const j = await this.call<{ tree: { path: string; type: string }[] }>(
      "GET",
      `${this.r(ref)}/git/trees/${sha}?recursive=1`,
    );
    return j.tree.filter((t) => t.type === "blob").map((t) => t.path);
  }
  async readFileBytes(ref: RepoRef, path: string, branch: string) {
    try {
      const j = await this.call<{ content?: string }>(
        "GET",
        `${this.r(ref)}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(branch)}`,
      );
      return j.content ? Buffer.from(j.content, "base64") : null;
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }

  async commitFiles(ref: RepoRef, branch: string, message: string, changes: FileChange[]) {
    const headSha = await this.branchSha(ref, branch);
    const head = await this.call<{ tree: { sha: string } }>("GET", `${this.r(ref)}/git/commits/${headSha}`);
    // Anything that is not text is uploaded on its own first, because a tree entry can only carry
    // text inline. Its identifier then goes into the tree in place of the content.
    const entries = await Promise.all(
      changes.map(async (c) => {
        if (c.content === null) return { path: c.path, mode: "100644", type: "blob", sha: null };
        if (c.encoding !== "base64") return { path: c.path, mode: "100644", type: "blob", content: c.content };
        const blob = await this.call<{ sha: string }>("POST", `${this.r(ref)}/git/blobs`, {
          content: c.content,
          encoding: "base64",
        });
        return { path: c.path, mode: "100644", type: "blob", sha: blob.sha };
      }),
    );
    const tree = await this.call<{ sha: string }>("POST", `${this.r(ref)}/git/trees`, {
      base_tree: head.tree.sha,
      tree: entries,
    });
    const commit = await this.call<{ sha: string }>("POST", `${this.r(ref)}/git/commits`, {
      message,
      tree: tree.sha,
      parents: [headSha],
    });
    await this.call("PATCH", `${this.r(ref)}/git/refs/heads/${encodeURIComponent(branch)}`, {
      sha: commit.sha,
      force: false,
    });
    return commit.sha;
  }
  async openPullRequest(ref: RepoRef, input: { title: string; body: string; head: string; base: string }) {
    return this.toPr(await this.call<PrJson>("POST", `${this.r(ref)}/pulls`, input));
  }
  async getPullRequest(ref: RepoRef, number: number) {
    return this.toPr(await this.call<PrJson>("GET", `${this.r(ref)}/pulls/${number}`));
  }
  async updatePullRequestBody(ref: RepoRef, number: number, body: string) {
    await this.call("PATCH", `${this.r(ref)}/pulls/${number}`, { body });
  }
  /** Closes a pull request without merging it. Used to clear up after a rehearsal. */
  async closePullRequest(ref: RepoRef, number: number) {
    await this.call("PATCH", `${this.r(ref)}/pulls/${number}`, { state: "closed" });
  }
  async commentOnPullRequest(ref: RepoRef, number: number, body: string) {
    await this.call("POST", `${this.r(ref)}/issues/${number}/comments`, { body });
  }
  async checks(ref: RepoRef, sha: string): Promise<CheckSummary> {
    const j = await this.call<{ check_runs: { name: string; status: string; conclusion: string | null }[] }>(
      "GET",
      `${this.r(ref)}/commits/${sha}/check-runs?per_page=100`,
    );
    const names = j.check_runs.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion }));
    return {
      total: names.length,
      completed: names.filter((n) => n.status === "completed").length,
      failed: names.filter((n) =>
        ["failure", "timed_out", "cancelled", "action_required"].includes(n.conclusion ?? ""),
      ).length,
      pending: names.filter((n) => n.status !== "completed").length,
      names,
    };
  }
  async mergeable(ref: RepoRef, number: number) {
    const j = await this.call<PrJson>("GET", `${this.r(ref)}/pulls/${number}`);
    if (j.state !== "open") return { ok: false, reason: "The pull request is not open" };
    // "clean" means branch protection is satisfied; "blocked" means reviews or checks are missing.
    if (
      j.mergeable_state === "clean" ||
      j.mergeable_state === "has_hooks" ||
      j.mergeable_state === "unstable"
    )
      return { ok: true };
    return { ok: false, reason: `GitHub reports the pull request as ${j.mergeable_state ?? "unknown"}` };
  }
  async merge(ref: RepoRef, number: number, method: "squash" | "merge" = "squash") {
    const j = await this.call<{ sha: string }>("PUT", `${this.r(ref)}/pulls/${number}/merge`, {
      merge_method: method,
    });
    return { sha: j.sha };
  }
  async revert(ref: RepoRef, number: number) {
    // The REST API has no revert endpoint: rebuild the files the PR touched from the merge commit's parent.
    const pr = await this.getPullRequest(ref, number);
    if (!pr.merged || !pr.mergeSha) throw new Error("Only merged pull requests can be reverted");
    const commit = await this.call<{ parents: { sha: string }[] }>(
      "GET",
      `${this.r(ref)}/git/commits/${pr.mergeSha}`,
    );
    const parent = commit.parents[0]?.sha;
    if (!parent) throw new Error("Merge commit has no parent");
    const files = await this.call<{ filename: string; status: string }[]>(
      "GET",
      `${this.r(ref)}/pulls/${number}/files?per_page=100`,
    );
    const branch = `autopilot/revert-${number}-${Date.now().toString(36)}`;
    await this.createBranch(ref, branch, await this.branchSha(ref, pr.base));
    const changes: FileChange[] = [];
    for (const f of files) {
      changes.push({
        path: f.filename,
        content: f.status === "added" ? null : await this.readFile(ref, f.filename, parent),
      });
    }
    await this.commitFiles(ref, branch, `Revert #${number}: ${pr.title}`, changes);
    return this.openPullRequest(ref, {
      title: `Revert: ${pr.title}`,
      body: `Reverts #${number} so the main branch matches production after a rollback.`,
      head: branch,
      base: pr.base,
    });
  }
  async createCheckRun(
    ref: RepoRef,
    input: {
      sha: string;
      name: string;
      conclusion: "success" | "failure" | "neutral";
      title: string;
      summary: string;
    },
  ) {
    await this.call("POST", `${this.r(ref)}/check-runs`, {
      name: input.name,
      head_sha: input.sha,
      status: "completed",
      conclusion: input.conclusion,
      output: { title: input.title, summary: input.summary },
    });
  }
}
