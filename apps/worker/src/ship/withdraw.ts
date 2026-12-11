// Taking back a change the checks rejected.
//
// A rejected change used to be commented on and left open, which put it in the owner's list looking
// exactly like one that passed: one click from going live, with the reason it was rejected sitting
// in a comment nobody reads. Fourteen had built up on one client.

import type { GitHubApi, RepoRef } from "@autopilot/connectors";

/**
 * Explains and then closes the pull request for a change that did not pass.
 *
 * The reason is posted first so it stays on the record, but the closing does not depend on it:
 * if the comment cannot be posted, the change is still withdrawn, because leaving a rejected
 * change open is the one outcome that can hurt the client's site.
 */
export async function withdrawRejectedChange(
  github: GitHubApi,
  repo: RepoRef,
  pullNumber: number,
  reasonPlain: string,
): Promise<void> {
  try {
    await github.commentOnPullRequest(repo, pullNumber, reasonPlain);
  } catch {
    // Said in the run log either way, so nothing is lost by carrying on.
  }
  await github.closePullRequest(repo, pullNumber);
}
