import { decodeBase64 } from "../base64.js";
import { parsePullUrl } from "../parse-url.js";
import { formatSummaryMarkdown } from "../findings.js";
import { buildHunkIndex, filterFindingsToHunks } from "../hunks.js";
import type {
  ChangedFile,
  ForgeAdapter,
  PostReviewOptions,
  PostReviewResult,
  PullContext,
  ReviewResult,
} from "../types.js";
import { httpJson, httpText, requireEnv } from "./http.js";

const INSTRUCTION_PATHS = [
  "AGENTS.md",
  "CLAUDE.md",
  ".gitlob/review.md",
  ".github/copilot-instructions.md",
  ".kiss-review.yml",
  ".kiss-review.yaml",
  ".kiss-review.json",
];

interface GhPull {
  title: string;
  body: string | null;
  number: number;
  html_url: string;
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
}

interface GhFile {
  filename: string;
  status: string;
  patch?: string;
  previous_filename?: string;
}

function mapStatus(s: string): ChangedFile["status"] {
  switch (s) {
    case "added":
      return "added";
    case "removed":
      return "removed";
    case "renamed":
      return "renamed";
    case "modified":
    case "changed":
      return "modified";
    default:
      return "unknown";
  }
}

function token(): string {
  return process.env.GITHUB_TOKEN?.trim() || requireEnv("GH_TOKEN");
}

function ghHeaders(extra?: Record<string, string>) {
  return {
    accept: "application/vnd.github+json",
    "user-agent": "kiss-review",
    "x-github-api-version": "2022-11-28",
    ...extra,
  };
}

export async function fetchGithubFileContent(
  owner: string,
  repo: string,
  path: string,
  ref: string,
  tok = token(),
): Promise<string | null> {
  try {
    const raw = await httpJson<{ content?: string; encoding?: string }>(
      `https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`,
      { token: tok, headers: ghHeaders() },
    );
    if (raw.content && raw.encoding === "base64") return decodeBase64(raw.content);
    return null;
  } catch {
    return null;
  }
}

async function fetchInstructions(
  owner: string,
  repo: string,
  ref: string,
  tok: string,
): Promise<PullContext["instructions"]> {
  const out: PullContext["instructions"] = [];
  for (const path of INSTRUCTION_PATHS) {
    const content = await fetchGithubFileContent(owner, repo, path, ref, tok);
    if (content) out.push({ path, content });
  }
  return out;
}

export const githubAdapter: ForgeAdapter = {
  name: "github",

  async fetchPull(url: string): Promise<PullContext> {
    const parsed = parsePullUrl(url);
    if (parsed.forge !== "github") throw new Error("not a GitHub URL");
    const tok = token();
    const { owner, repo, number } = parsed;

    const pull = await httpJson<GhPull>(
      `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
      { token: tok, headers: ghHeaders() },
    );

    const files = await httpJson<GhFile[]>(
      `https://api.github.com/repos/${owner}/${repo}/pulls/${number}/files?per_page=100`,
      { token: tok, headers: ghHeaders() },
    );

    const diff = await httpText(
      `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
      {
        token: tok,
        headers: ghHeaders({ accept: "application/vnd.github.v3.diff" }),
      },
    );

    const instructions = await fetchInstructions(owner, repo, pull.head.sha, tok);

    return {
      forge: "github",
      url: pull.html_url,
      owner,
      repo,
      number: pull.number,
      title: pull.title,
      body: pull.body ?? "",
      baseRef: pull.base.ref,
      headRef: pull.head.ref,
      baseSha: pull.base.sha,
      headSha: pull.head.sha,
      diff,
      files: files.map((f) => ({
        path: f.filename,
        status: mapStatus(f.status),
        patch: f.patch,
      })),
      instructions,
    };
  },

  async postReview(ctx, review, opts): Promise<PostReviewResult> {
    const body = formatSummaryMarkdown(review);
    const hunks = buildHunkIndex(ctx.files);
    const lined = filterFindingsToHunks(
      review.findings.filter((f) => f.line != null),
      hunks,
    );
    const inline = lined.map((f) => ({
      path: f.path,
      line: f.line!,
      side: "RIGHT" as const,
      body: `**[${f.severity}] ${f.title}**\n\n${f.body}`,
    }));

    const hasError = review.findings.some((f) => f.severity === "error");
    const event =
      opts.requestChangesOnError && hasError ? "REQUEST_CHANGES" : "COMMENT";

    if (opts.dryRun) {
      return {
        dryRun: true,
        commentCount: inline.length,
        event,
      };
    }

    const tok = token();
    const headers = ghHeaders({ "content-type": "application/json" });

    const created = await httpJson<{ html_url?: string }>(
      `https://api.github.com/repos/${ctx.owner}/${ctx.repo}/pulls/${ctx.number}/reviews`,
      {
        method: "POST",
        token: tok,
        headers,
        body: JSON.stringify({
          commit_id: ctx.headSha,
          body,
          event,
          comments: inline.slice(0, 30),
        }),
      },
    );

    let checkRunUrl: string | undefined;
    if (opts.createCheckRun) {
      checkRunUrl = await createCheckRun(ctx, review, tok, headers).catch(() => undefined);
    }

    return {
      dryRun: false,
      commentCount: inline.length,
      summaryUrl: created.html_url,
      checkRunUrl,
      event,
    };
  },
};

async function createCheckRun(
  ctx: PullContext,
  review: ReviewResult,
  tok: string,
  headers: Record<string, string>,
): Promise<string | undefined> {
  const hasError = review.findings.some((f) => f.severity === "error");
  const hasWarn = review.findings.some((f) => f.severity === "warning");
  const conclusion = hasError ? "failure" : hasWarn ? "neutral" : "success";
  const created = await httpJson<{ html_url?: string }>(
    `https://api.github.com/repos/${ctx.owner}/${ctx.repo}/check-runs`,
    {
      method: "POST",
      token: tok,
      headers,
      body: JSON.stringify({
        name: "kiss-review",
        head_sha: ctx.headSha,
        status: "completed",
        conclusion,
        output: {
          title: `kiss-review: ${review.findings.length} finding(s)`,
          summary: review.summary.slice(0, 65000),
        },
      }),
    },
  );
  return created.html_url;
}

export function mapGithubInlineComments(review: ReviewResult) {
  return review.findings
    .filter((f) => f.line != null)
    .map((f) => ({
      path: f.path,
      line: f.line!,
      side: "RIGHT" as const,
      body: `**[${f.severity}] ${f.title}**\n\n${f.body}`,
    }));
}
