// In memory GitHub used when GITHUB_MOCK=1 or no GitHub App is configured (BLOCKERS.md).
// Behaves like a repo with branches, commits, pull requests, checks and branch protection.
import { createHash } from "node:crypto";
import type { CheckSummary, FileChange, GitHubApi, PullRequest, RepoRef } from "./types";

interface Branch {
  sha: string;
  files: Map<string, string>;
  /** Files at the commit the branch was created from, so a merge applies only this branch's changes. */
  forkedFrom?: Map<string, string>;
}

export interface MockGitHubOptions {
  files: Record<string, string>; // initial main branch
  defaultBranch?: string;
  /** Branch protection: require this many approving reviews before merge (agents never bypass it). */
  requiredReviews?: number;
  /** Check run results per new head commit. Default: one green "build" check. */
  checksFor?: (branch: string, files: Map<string, string>) => CheckSummary["names"];
}

export type MockEvent =
  | { type: "commit"; ref: RepoRef; branch: string; sha: string; files: Map<string, string> }
  | { type: "merge"; ref: RepoRef; base: string; sha: string; files: Map<string, string>; pr: number };

const sha = (s: string) => createHash("sha1").update(s).digest("hex");

/** Everything the mock repo holds, as plain JSON, so a local demo survives a worker restart. */
export interface MockGitHubState {
  branches: [string, { sha: string; files: Record<string, string>; forkedFrom?: Record<string, string> }][];
  prs: [number, PullRequest][];
  comments: { pr: number; body: string }[];
  checkRuns: { sha: string; name: string; conclusion: string; summary: string }[];
  approvals: number[];
  checksBySha: [string, CheckSummary["names"]][];
  nextPr: number;
  preMerge: [number, Record<string, string>][];
  prChanges: [number, string[]][];
}
const obj = (m: Map<string, string>) => Object.fromEntries(m);
const map = (o: Record<string, string>) => new Map(Object.entries(o));

export class MockGitHub implements GitHubApi {
  readonly branches = new Map<string, Branch>();
  readonly prs = new Map<number, PullRequest>();
  readonly comments: { pr: number; body: string }[] = [];
  readonly checkRuns: { sha: string; name: string; conclusion: string; summary: string }[] = [];
  readonly approvals = new Set<number>();
  private checksBySha = new Map<string, CheckSummary["names"]>();
  private listeners: ((e: MockEvent) => void)[] = [];
  private nextPr = 1;
  readonly main: string;

  constructor(private readonly opts: MockGitHubOptions) {
    this.main = opts.defaultBranch ?? "main";
    const files = new Map(Object.entries(opts.files));
    this.branches.set(this.main, { sha: sha(JSON.stringify([...files])), files });
  }

  on(fn: (e: MockEvent) => void) {
    this.listeners.push(fn);
  }

  snapshot(): MockGitHubState {
    return {
      branches: [...this.branches].map(([n, b]) => [
        n,
        { sha: b.sha, files: obj(b.files), ...(b.forkedFrom ? { forkedFrom: obj(b.forkedFrom) } : {}) },
      ]),
      prs: [...this.prs],
      comments: this.comments,
      checkRuns: this.checkRuns,
      approvals: [...this.approvals],
      checksBySha: [...this.checksBySha],
      nextPr: this.nextPr,
      preMerge: [...this.preMerge].map(([n, m]) => [n, obj(m)]),
      prChanges: [...this.prChanges],
    };
  }

  restore(s: MockGitHubState) {
    this.branches.clear();
    for (const [n, b] of s.branches)
      this.branches.set(n, {
        sha: b.sha,
        files: map(b.files),
        ...(b.forkedFrom ? { forkedFrom: map(b.forkedFrom) } : {}),
      });
    this.prs.clear();
    for (const [n, pr] of s.prs) this.prs.set(n, pr);
    this.comments.splice(0, this.comments.length, ...s.comments);
    this.checkRuns.splice(0, this.checkRuns.length, ...s.checkRuns);
    this.approvals.clear();
    for (const a of s.approvals) this.approvals.add(a);
    this.checksBySha = new Map(s.checksBySha);
    this.nextPr = s.nextPr;
    this.preMerge = new Map(s.preMerge.map(([n, o]) => [n, map(o)]));
    this.prChanges = new Map(s.prChanges);
  }

  /** Test helper: a human reviewer approves the pull request (satisfies branch protection). */
  approveReview(number: number) {
    this.approvals.add(number);
  }

  private branch(name: string): Branch {
    const b = this.branches.get(name);
    if (!b) throw new Error(`branch ${name} not found`);
    return b;
  }

  private emit(e: MockEvent) {
    for (const l of this.listeners) l(e);
  }

  async defaultBranch() {
    return this.main;
  }
  async branchSha(_ref: RepoRef, branch: string) {
    return this.branch(branch).sha;
  }
  async createBranch(_ref: RepoRef, branch: string, fromSha: string) {
    const src = [...this.branches.values()].find((b) => b.sha === fromSha);
    if (!src) throw new Error(`commit ${fromSha} not found`);
    if (this.branches.has(branch)) throw new Error(`branch ${branch} already exists`);
    this.branches.set(branch, { sha: src.sha, files: new Map(src.files), forkedFrom: new Map(src.files) });
  }
  async readFile(_ref: RepoRef, path: string, branch: string) {
    return this.branch(branch).files.get(path) ?? null;
  }

  async readFileBytes(_ref: RepoRef, path: string, branch: string) {
    const text = this.branch(branch).files.get(path);
    return text === undefined ? null : Buffer.from(text, "binary");
  }
  async listFiles(_ref: RepoRef, branch: string) {
    return [...this.branch(branch).files.keys()].sort();
  }
  async commitFiles(ref: RepoRef, branch: string, message: string, changes: FileChange[]) {
    const b = this.branch(branch);
    for (const c of changes) {
      if (c.content === null) b.files.delete(c.path);
      else b.files.set(c.path, c.content);
    }
    b.sha = sha(`${b.sha}|${message}|${JSON.stringify(changes)}`);
    this.checksBySha.set(
      b.sha,
      this.opts.checksFor?.(branch, b.files) ?? [
        { name: "build", conclusion: "success", status: "completed" },
      ],
    );
    for (const pr of this.prs.values()) if (pr.head === branch && pr.state === "open") pr.headSha = b.sha;
    this.emit({ type: "commit", ref, branch, sha: b.sha, files: new Map(b.files) });
    return b.sha;
  }
  async openPullRequest(ref: RepoRef, input: { title: string; body: string; head: string; base: string }) {
    const number = this.nextPr++;
    const pr: PullRequest = {
      number,
      url: `https://github.com/${ref.owner}/${ref.repo}/pull/${number}`,
      title: input.title,
      body: input.body,
      head: input.head,
      base: input.base,
      headSha: this.branch(input.head).sha,
      state: "open",
      merged: false,
    };
    this.prs.set(number, pr);
    return { ...pr };
  }
  async getPullRequest(_ref: RepoRef, number: number) {
    const pr = this.prs.get(number);
    if (!pr) throw new Error(`pull request ${number} not found`);
    return { ...pr };
  }
  async updatePullRequestBody(_ref: RepoRef, number: number, body: string) {
    const pr = this.prs.get(number);
    if (pr) pr.body = body;
  }
  async closePullRequest(_ref: RepoRef, number: number) {
    const pr = this.prs.get(number);
    if (pr) pr.state = "closed";
  }
  async commentOnPullRequest(_ref: RepoRef, number: number, body: string) {
    this.comments.push({ pr: number, body });
  }
  async checks(_ref: RepoRef, headSha: string): Promise<CheckSummary> {
    const names = [
      ...(this.checksBySha.get(headSha) ?? []),
      ...this.checkRuns
        .filter((c) => c.sha === headSha)
        .map((c) => ({ name: c.name, conclusion: c.conclusion, status: "completed" })),
    ];
    return {
      total: names.length,
      completed: names.filter((n) => n.status === "completed").length,
      failed: names.filter((n) => n.conclusion === "failure").length,
      pending: names.filter((n) => n.status !== "completed").length,
      names,
    };
  }
  async mergeable(ref: RepoRef, number: number) {
    const pr = await this.getPullRequest(ref, number);
    if (pr.state !== "open") return { ok: false, reason: "The pull request is not open" };
    const c = await this.checks(ref, pr.headSha);
    if (c.failed > 0 || c.pending > 0) return { ok: false, reason: "Required checks have not passed" };
    if ((this.opts.requiredReviews ?? 0) > 0 && !this.approvals.has(number)) {
      return { ok: false, reason: "Branch protection needs an approving review" };
    }
    return { ok: true };
  }
  async merge(ref: RepoRef, number: number) {
    const m = await this.mergeable(ref, number);
    if (!m.ok) throw new Error(`Merge blocked: ${m.reason}`);
    const pr = this.prs.get(number)!;
    const head = this.branch(pr.head);
    const base = this.branch(pr.base);
    this.preMerge.set(number, new Map(base.files));
    const fork = head.forkedFrom ?? new Map<string, string>();
    this.prChanges.set(
      number,
      [...new Set([...head.files.keys(), ...fork.keys()])].filter((p) => head.files.get(p) !== fork.get(p)),
    );
    const merged = new Map(base.files);
    for (const [p, c] of head.files) if (fork.get(p) !== c) merged.set(p, c);
    for (const p of fork.keys()) if (!head.files.has(p)) merged.delete(p);
    base.files = merged;
    base.sha = sha(`merge|${base.sha}|${head.sha}`);
    pr.state = "closed";
    pr.merged = true;
    pr.mergeSha = base.sha;
    this.emit({ type: "merge", ref, base: pr.base, sha: base.sha, files: new Map(base.files), pr: number });
    return { sha: base.sha };
  }
  async revert(ref: RepoRef, number: number) {
    const pr = await this.getPullRequest(ref, number);
    if (!pr.merged) throw new Error("Only merged pull requests can be reverted");
    // Rebuild the pre merge tree from the base parent: the mock keeps it on the head branch's base snapshot.
    const branch = `revert-${number}`;
    await this.createBranch(ref, branch, this.branch(pr.base).sha);
    const before = this.preMerge.get(number);
    const touched = this.prChanges.get(number) ?? [];
    if (before) {
      const changes: FileChange[] = touched.map((p) => ({ path: p, content: before.get(p) ?? null }));
      await this.commitFiles(ref, branch, `Revert #${number}`, changes);
    }
    return this.openPullRequest(ref, {
      title: `Revert "${pr.title}"`,
      body: `Reverts #${number}`,
      head: branch,
      base: pr.base,
    });
  }
  /** Snapshot of the base before each merge, for revert. */
  private preMerge = new Map<number, Map<string, string>>();
  /** Paths each merged pull request changed. */
  private prChanges = new Map<number, string[]>();
  async createCheckRun(
    _ref: RepoRef,
    input: {
      sha: string;
      name: string;
      conclusion: "success" | "failure" | "neutral";
      title: string;
      summary: string;
    },
  ) {
    this.checkRuns.push({
      sha: input.sha,
      name: input.name,
      conclusion: input.conclusion,
      summary: input.summary,
    });
  }
}
