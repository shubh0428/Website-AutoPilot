import { describe, expect, it, vi } from "vitest";
import type { GitHubApi, RepoRef } from "@autopilot/connectors";
import { withdrawRejectedChange } from "./withdraw";

const repo: RepoRef = { owner: "someone", repo: "their-site" };

const api = (over: Partial<GitHubApi> = {}) =>
  ({
    commentOnPullRequest: vi.fn(async () => undefined),
    closePullRequest: vi.fn(async () => undefined),
    ...over,
  }) as unknown as GitHubApi;

describe("withdrawing a change the checks rejected", () => {
  it("closes the pull request, so it cannot be merged by mistake", async () => {
    const github = api();
    await withdrawRejectedChange(github, repo, 41, "The page paints its main content 1032 ms later.");
    expect(github.closePullRequest).toHaveBeenCalledWith(repo, 41);
  });

  it("leaves the reason on the pull request before closing it", async () => {
    const github = api();
    await withdrawRejectedChange(github, repo, 41, "The page paints its main content 1032 ms later.");
    expect(github.commentOnPullRequest).toHaveBeenCalledWith(
      repo,
      41,
      "The page paints its main content 1032 ms later.",
    );
  });

  // Leaving a rejected change open is the one outcome that can reach the client's live site, so it
  // must not depend on a comment going through.
  it("still closes it when the comment cannot be posted", async () => {
    const github = api({
      commentOnPullRequest: vi.fn(async () => {
        throw new Error("GitHub said 403");
      }),
    });
    await expect(withdrawRejectedChange(github, repo, 41, "no good")).resolves.toBeUndefined();
    expect(github.closePullRequest).toHaveBeenCalledWith(repo, 41);
  });

  it("gives up loudly if it cannot close, rather than reporting success", async () => {
    const github = api({
      closePullRequest: vi.fn(async () => {
        throw new Error("GitHub said 403");
      }),
    });
    await expect(withdrawRejectedChange(github, repo, 41, "no good")).rejects.toThrow("403");
  });
});
