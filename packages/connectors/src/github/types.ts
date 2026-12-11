// The slice of the GitHub API the agents use. Real (REST with a GitHub App installation token)
// and mock (in memory) implementations share this interface so the pipeline is testable without keys.

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface FileChange {
  path: string;
  content: string | null; // null deletes the file
  /**
   * How `content` is written. Text by default.
   *
   * A picture is not text: handing its bytes over as a string mangles them, so a smaller image
   * could never be committed and the one real fix for an oversized photograph was out of reach.
   */
  encoding?: "utf-8" | "base64";
}

export interface PullRequest {
  number: number;
  url: string;
  title: string;
  body: string;
  head: string; // branch
  base: string;
  headSha: string;
  state: "open" | "closed";
  merged: boolean;
  mergeSha?: string;
}

export interface CheckSummary {
  total: number;
  completed: number;
  failed: number;
  pending: number;
  names: { name: string; conclusion: string | null; status: string }[];
}

export interface GitHubApi {
  defaultBranch(ref: RepoRef): Promise<string>;
  branchSha(ref: RepoRef, branch: string): Promise<string>;
  createBranch(ref: RepoRef, branch: string, fromSha: string): Promise<void>;
  readFile(ref: RepoRef, path: string, branch: string): Promise<string | null>;
  /** The raw bytes of a file, for anything that is not text. */
  readFileBytes(ref: RepoRef, path: string, branch: string): Promise<Buffer | null>;
  listFiles(ref: RepoRef, branch: string): Promise<string[]>;
  /** One commit with every change, on top of the branch head. Returns the new commit sha. */
  commitFiles(ref: RepoRef, branch: string, message: string, changes: FileChange[]): Promise<string>;
  openPullRequest(
    ref: RepoRef,
    input: { title: string; body: string; head: string; base: string },
  ): Promise<PullRequest>;
  getPullRequest(ref: RepoRef, number: number): Promise<PullRequest>;
  updatePullRequestBody(ref: RepoRef, number: number, body: string): Promise<void>;
  /** Closes a pull request without merging it. Used to clear up after a rehearsal. */
  closePullRequest(ref: RepoRef, number: number): Promise<void>;
  commentOnPullRequest(ref: RepoRef, number: number, body: string): Promise<void>;
  checks(ref: RepoRef, sha: string): Promise<CheckSummary>;
  /** Whether branch protection lets a merge happen right now (required checks and reviews). */
  mergeable(ref: RepoRef, number: number): Promise<{ ok: boolean; reason?: string }>;
  merge(ref: RepoRef, number: number, method?: "squash" | "merge"): Promise<{ sha: string }>;
  /** Opens a pull request that reverts a merged one, so main matches production after a rollback. */
  revert(ref: RepoRef, number: number): Promise<PullRequest>;
  createCheckRun(
    ref: RepoRef,
    input: {
      sha: string;
      name: string;
      conclusion: "success" | "failure" | "neutral";
      title: string;
      summary: string;
    },
  ): Promise<void>;
}

/** Branch naming rule from spec section 10: autopilot/<rule-id>-<short-slug>-<yyyymmdd>. */
export function fixBranchName(ruleId: string, title: string, date = new Date()): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 5)
    .join("-");
  const ymd = date.toISOString().slice(0, 10).replace(/-/g, "");
  return `autopilot/${ruleId.toLowerCase()}-${slug || "fix"}-${ymd}`;
}
