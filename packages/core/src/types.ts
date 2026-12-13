/** Severity for a single review finding. */
export type Severity = "info" | "warning" | "error";

/** One machine-readable finding from the review agent. */
export interface Finding {
  path: string;
  /** 1-based line in the new file; omit for file-level notes. */
  line?: number;
  severity: Severity;
  title: string;
  body: string;
}

/** Validated agent output. */
export interface ReviewResult {
  summary: string;
  findings: Finding[];
}

/** A file touched by the pull/merge request. */
export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "removed" | "renamed" | "unknown";
  patch?: string;
  /** Full new-file content when available (truncated by adapter). */
  content?: string;
}

/** Normalized pull/MR context for any forge. */
export interface PullContext {
  forge: "github" | "gitlab" | "gitlob";
  url: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  body: string;
  baseRef: string;
  headRef: string;
  baseSha: string;
  headSha: string;
  /** Unified or patch-style diff for the whole PR. */
  diff: string;
  files: ChangedFile[];
  /** Instruction files found on the head (AGENTS.md, etc.). */
  instructions: Array<{ path: string; content: string }>;
}

export interface PostReviewOptions {
  dryRun: boolean;
  /** GitHub: REQUEST_CHANGES when any error finding exists. */
  requestChangesOnError?: boolean;
  /** GitHub: create a check run named kiss-review. */
  createCheckRun?: boolean;
}

export interface PostReviewResult {
  summaryUrl?: string;
  checkRunUrl?: string;
  commentCount: number;
  dryRun: boolean;
  event?: string;
}

export interface ForgeAdapter {
  readonly name: PullContext["forge"];
  fetchPull(url: string): Promise<PullContext>;
  postReview(ctx: PullContext, review: ReviewResult, opts: PostReviewOptions): Promise<PostReviewResult>;
}

export interface ParsedPullUrl {
  forge: PullContext["forge"];
  owner: string;
  repo: string;
  number: number;
  /** Host for self-hosted GitLab / GitLob (no scheme). */
  host?: string;
  /** Full origin for API base (scheme + host). */
  origin?: string;
}
