import {
  fetchGithubFileContent,
  injectProcessEnv,
  kvIdempotencyStore,
  runReviewPipeline,
} from "@kiss-review/core";
import { juryFromEnv, runnerFromEnv, type ReviewJob, type WorkerEnv } from "./model.js";

export async function runReviewJob(env: WorkerEnv, job: ReviewJob): Promise<{
  ok: true;
  skipped?: boolean;
  reason?: string;
  findings?: number;
  summaryUrl?: string;
  dryRun?: boolean;
}> {
  injectProcessEnv({
    GITHUB_TOKEN: env.GITHUB_TOKEN,
    GH_TOKEN: env.GITHUB_TOKEN,
    GITLAB_TOKEN: env.GITLAB_TOKEN,
    GITLOB_TOKEN: env.GITLOB_TOKEN,
    GITLOB_HOST: env.GITLOB_HOST,
  });

  const dryRun = job.dryRun === true || env.DRY_RUN === "1" || env.DRY_RUN === "true";
  const jury = juryFromEnv(env);
  const result = await runReviewPipeline({
    url: job.url,
    runner: runnerFromEnv(env),
    runnerFactory: (spec) => runnerFromEnv(env, spec),
    jury,
    dryRun,
    idempotency: env.IDEMPOTENCY ? kvIdempotencyStore(env.IDEMPOTENCY) : undefined,
    fetchHeadFile: async (ctx, path) => {
      if (ctx.forge !== "github") return null;
      return fetchGithubFileContent(ctx.owner, ctx.repo, path, ctx.headSha);
    },
  });

  if (result.skipped) {
    return { ok: true, skipped: true, reason: result.reason };
  }

  return {
    ok: true,
    findings: result.review?.findings.length ?? 0,
    summaryUrl: result.posted?.summaryUrl,
    dryRun: result.posted?.dryRun,
  };
}
