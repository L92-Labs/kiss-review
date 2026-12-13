import { parsePullUrl } from "../parse-url.js";
import { formatSummaryMarkdown } from "../findings.js";
import type { ChangedFile, ForgeAdapter, PostReviewResult, PullContext } from "../types.js";
import { httpJson, requireEnv } from "./http.js";

interface LobPull {
  number?: number;
  title?: string;
  body?: string;
  description?: string;
  source_ref?: string;
  target_ref?: string;
  source_sha?: string;
  target_sha?: string;
  head_sha?: string;
  base_sha?: string;
}

interface LobCompare {
  files?: Array<{ path?: string; status?: string; patch?: string; diff?: string }>;
  patch?: string;
  diff?: string;
  unified?: string;
}

function apiBase(): string {
  const configuredHost = process.env.GITLOB_HOST?.trim();
  if (!configuredHost) {
    throw new Error("Set GITLOB_HOST to your GitLob API host before running a review");
  }
  const host = configuredHost.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return `https://${host}`;
}

function token(): string {
  return process.env.GITLOB_TOKEN?.trim() || requireEnv("GITLOB_TOKEN");
}

function mapStatus(s?: string): ChangedFile["status"] {
  switch ((s ?? "").toLowerCase()) {
    case "added":
    case "add":
      return "added";
    case "removed":
    case "deleted":
    case "delete":
      return "removed";
    case "renamed":
    case "rename":
      return "renamed";
    case "modified":
    case "changed":
      return "modified";
    default:
      return "unknown";
  }
}

export const gitlobAdapter: ForgeAdapter = {
  name: "gitlob",

  async fetchPull(url: string): Promise<PullContext> {
    const parsed = parsePullUrl(url);
    if (parsed.forge !== "gitlob") throw new Error("not a GitLob URL");
    const base = apiBase();
    const tok = token();
    const { owner, repo, number } = parsed;

    const pullRes = await httpJson<{ ok?: boolean; pull: LobPull }>(
      `${base}/v1/repos/${owner}/${repo}/pulls/${number}`,
      { token: tok, tokenHeader: "gitlob" },
    );
    const pull = pullRes.pull;

    let diff = "";
    let files: ChangedFile[] = [];
    try {
      const cmp = await httpJson<{ ok?: boolean; compare: LobCompare }>(
        `${base}/v1/repos/${owner}/${repo}/pulls/${number}/diff`,
        { token: tok, tokenHeader: "gitlob" },
      );
      const compare = cmp.compare ?? {};
      diff = compare.diff ?? compare.patch ?? compare.unified ?? "";
      if (Array.isArray(compare.files)) {
        files = compare.files.map((f) => ({
          path: f.path ?? "unknown",
          status: mapStatus(f.status),
          patch: f.patch ?? f.diff,
        }));
        if (!diff) {
          diff = files.map((f) => f.patch ?? "").filter(Boolean).join("\n\n");
        }
      }
    } catch {
      // diff optional; still review with metadata
    }

    const headSha = pull.head_sha ?? pull.source_sha ?? "";
    const baseSha = pull.base_sha ?? pull.target_sha ?? "";

    return {
      forge: "gitlob",
      url,
      owner,
      repo,
      number,
      title: pull.title ?? `PR #${number}`,
      body: pull.body ?? pull.description ?? "",
      baseRef: pull.target_ref ?? "main",
      headRef: pull.source_ref ?? "head",
      baseSha,
      headSha,
      diff,
      files,
      instructions: [],
    };
  },

  async postReview(ctx, review, opts): Promise<PostReviewResult> {
    const body = formatSummaryMarkdown(review);
    if (opts.dryRun) {
      return { dryRun: true, commentCount: review.findings.length };
    }
    const base = apiBase();
    const tok = token();

    await httpJson(`${base}/v1/repos/${ctx.owner}/${ctx.repo}/comments`, {
      method: "POST",
      token: tok,
      tokenHeader: "gitlob",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetKind: "pull",
        targetId: String(ctx.number),
        label: "review",
        body,
      }),
    });

    let posted = 0;
    if (ctx.headSha) {
      for (const f of review.findings.filter((x) => x.line != null).slice(0, 30)) {
        try {
          await httpJson(`${base}/v1/repos/${ctx.owner}/${ctx.repo}/pulls/${ctx.number}/review-comments`, {
            method: "POST",
            token: tok,
            tokenHeader: "gitlob",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              path: f.path,
              line: f.line,
              commitSha: ctx.headSha,
              text: `**[${f.severity}] ${f.title}**\n\n${f.body}`,
              side: "RIGHT",
            }),
          });
          posted += 1;
        } catch {
          // skip unmappable lines
        }
      }
    }

    return { dryRun: false, commentCount: posted, summaryUrl: ctx.url };
  },
};
