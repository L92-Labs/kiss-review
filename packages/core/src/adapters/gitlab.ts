import { parsePullUrl } from "../parse-url.js";
import { formatSummaryMarkdown } from "../findings.js";
import type { ChangedFile, ForgeAdapter, PostReviewResult, PullContext } from "../types.js";
import { httpJson, requireEnv } from "./http.js";

interface GlMr {
  title: string;
  description: string | null;
  iid: number;
  web_url: string;
  source_branch: string;
  target_branch: string;
  diff_refs?: { base_sha?: string; head_sha?: string; start_sha?: string };
  sha?: string;
}

interface GlChange {
  old_path: string;
  new_path: string;
  new_file: boolean;
  deleted_file: boolean;
  renamed_file: boolean;
  diff: string;
}

function gitlabToken(): string {
  return process.env.GITLAB_TOKEN?.trim() || requireEnv("GITLAB_TOKEN");
}

function mapStatus(c: GlChange): ChangedFile["status"] {
  if (c.new_file) return "added";
  if (c.deleted_file) return "removed";
  if (c.renamed_file) return "renamed";
  return "modified";
}

function projectPathFromUrl(url: string): string {
  const parsed = parsePullUrl(url);
  // GitLab path is everything before /-/merge_requests/
  const m = url.match(/^https?:\/\/[^/]+\/(.+?)\/-\/merge_requests\//i);
  if (!m) throw new Error("could not extract GitLab project path");
  return m[1];
}

export const gitlabAdapter: ForgeAdapter = {
  name: "gitlab",

  async fetchPull(url: string): Promise<PullContext> {
    const parsed = parsePullUrl(url);
    if (parsed.forge !== "gitlab") throw new Error("not a GitLab URL");
    const origin = parsed.origin ?? `https://${parsed.host}`;
    const projectPath = projectPathFromUrl(url);
    const projectEnc = encodeURIComponent(projectPath);
    const tok = gitlabToken();
    const api = `${origin}/api/v4`;

    const mr = await httpJson<GlMr>(`${api}/projects/${projectEnc}/merge_requests/${parsed.number}`, {
      token: tok,
      tokenHeader: "private",
    });

    const changes = await httpJson<{ changes: GlChange[] }>(
      `${api}/projects/${projectEnc}/merge_requests/${parsed.number}/changes`,
      { token: tok, tokenHeader: "private" },
    );

    const headSha = mr.diff_refs?.head_sha ?? mr.sha ?? "";
    const baseSha = mr.diff_refs?.base_sha ?? mr.diff_refs?.start_sha ?? "";
    const files: ChangedFile[] = (changes.changes ?? []).map((c) => ({
      path: c.new_path || c.old_path,
      status: mapStatus(c),
      patch: c.diff,
    }));
    const diff = files.map((f) => f.patch ?? "").filter(Boolean).join("\n\n");

    const ownerParts = projectPath.split("/");
    const repo = ownerParts.pop() ?? projectPath;
    const owner = ownerParts.join("/") || repo;

    return {
      forge: "gitlab",
      url: mr.web_url,
      owner,
      repo,
      number: mr.iid,
      title: mr.title,
      body: mr.description ?? "",
      baseRef: mr.target_branch,
      headRef: mr.source_branch,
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
    const origin = process.env.GITLAB_HOST
      ? `https://${process.env.GITLAB_HOST.replace(/^https?:\/\//, "")}`
      : (() => {
          const m = ctx.url.match(/^(https?:\/\/[^/]+)/);
          return m?.[1] ?? "https://gitlab.com";
        })();
    const projectPath = `${ctx.owner}/${ctx.repo}`.replace(/^\/+|\/+$/g, "");
    // owner may already be group/sub; rebuild from URL when possible
    const fromUrl = ctx.url.match(/^https?:\/\/[^/]+\/(.+?)\/-\/merge_requests\//i);
    const projectEnc = encodeURIComponent(fromUrl?.[1] ?? projectPath);
    const tok = gitlabToken();
    const api = `${origin}/api/v4`;

    await httpJson(`${api}/projects/${projectEnc}/merge_requests/${ctx.number}/notes`, {
      method: "POST",
      token: tok,
      tokenHeader: "private",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body }),
    });

    let posted = 0;
    for (const f of review.findings.filter((x) => x.line != null).slice(0, 30)) {
      try {
        await httpJson(
          `${api}/projects/${projectEnc}/merge_requests/${ctx.number}/discussions`,
          {
            method: "POST",
            token: tok,
            tokenHeader: "private",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              body: `**[${f.severity}] ${f.title}**\n\n${f.body}`,
              position: {
                position_type: "text",
                base_sha: ctx.baseSha,
                start_sha: ctx.baseSha,
                head_sha: ctx.headSha,
                new_path: f.path,
                new_line: f.line,
              },
            }),
          },
        );
        posted += 1;
      } catch {
        // line may not map cleanly; summary note already posted
      }
    }

    return { dryRun: false, commentCount: posted, summaryUrl: ctx.url };
  },
};
