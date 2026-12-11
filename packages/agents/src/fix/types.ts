// Contracts for the Fix agents (spec section 6, P3 scope: Gatekeeper, Marker, Cartographer, Scribe,
// Lantern, Sprinter). A fixer reads the repo through RepoReader and returns file changes; the
// connector turns them into a pull request. Fixers are deterministic; when an LLM is available
// they use it for copy (titles, descriptions, alt text) and fall back to templates otherwise.
import type { AgentName, Evidence, Fact, LLM, Site, Tier } from "@autopilot/core";

export interface RepoReader {
  list(): Promise<string[]>;
  read(path: string): Promise<string | null>;
  /** The raw bytes of a file, for anything that is not text. */
  readBytes?(path: string): Promise<Buffer | null>;
}

export interface IssueInput {
  id: string;
  ruleId: string;
  titlePlain: string;
  pageUrl?: string | null;
  evidence: Evidence;
}

export interface FixInput {
  site: Site;
  issue: IssueInput;
  repo: RepoReader;
  facts: Fact[];
  /** Pages the last crawl saw, for sitemaps, llms.txt and redirects. */
  pages: {
    url: string;
    status: number;
    title: string | null;
    h1: string | null;
    description: string | null;
    private: boolean;
  }[];
  llm?: { mid: LLM; fast: LLM };
  bannedClaims?: string[];
  /**
   * Resizing a picture, when the caller can do it.
   *
   * Passed in rather than imported, so the fix rules stay free of image libraries and can still be
   * read, tested and reasoned about without one.
   */
  images?: {
    shrink(input: Buffer, maxWidth: number): Promise<{ bytes: Buffer; width: number } | null>;
  };
}

export interface FileEdit {
  path: string;
  content: string | null;
  /**
   * How the content is written. Text by default.
   *
   * A picture handed over as a string is corrupted on the way, so the one real fix for a photograph
   * several times larger than the space it is shown in could not be made at all.
   */
  encoding?: "utf-8" | "base64";
}

export interface FixDraft {
  agent: AgentName;
  ruleId: string;
  ruleName: string;
  tier: Tier;
  titlePlain: string;
  whyPlain: string;
  files: FileEdit[];
}

export type Fixer = (input: FixInput) => Promise<FixDraft | null>;

/** Raised when a fix needs the coding agent (an LLM with repo access) rather than a template. */
export class NeedsCodingAgentError extends Error {
  override name = "NeedsCodingAgentError";
}
