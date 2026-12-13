import { adapterForUrl } from "./adapters/index.js";
import {
  filterPathsByConfig,
  parseKissReviewConfig,
  severityAtLeast,
  type KissReviewConfig,
  type JuryModelSpec,
} from "./config.js";
import { buildReviewMessage, resolveReviewPrompt } from "./context.js";
import { buildHunkIndex, filterFindingsToHunks } from "./hunks.js";
import { reviewIdempotencyKey, type IdempotencyStore } from "./idempotency.js";
import { mergeJuryReviews } from "./jury.js";
import { enrichRelatedFiles, filterChangedFiles } from "./related.js";
import type { ReviewRunner } from "./runner/types.js";
import type { PostReviewResult, PullContext, ReviewResult } from "./types.js";

export type RunnerFactory = (spec: JuryModelSpec) => ReviewRunner;

export interface PipelineOptions {
  url: string;
  /** Single runner, or factory when jury/models differ. */
  runner: ReviewRunner;
  runnerFactory?: RunnerFactory;
  jury?: JuryModelSpec[];
  dryRun?: boolean;
  prompt?: string;
  configOverride?: KissReviewConfig;
  idempotency?: IdempotencyStore;
  /** Fetch a file from PR head (for related files + config). */
  fetchHeadFile?: (ctx: PullContext, path: string) => Promise<string | null>;
}

export interface PipelineResult {
  skipped: boolean;
  reason?: string;
  ctx?: PullContext;
  review?: ReviewResult;
  posted?: PostReviewResult;
  config: KissReviewConfig;
}

const CONFIG_PATHS = [".kiss-review.yml", ".kiss-review.yaml", ".kiss-review.json"];

export async function runReviewPipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const adapter = adapterForUrl(opts.url);
  const ctx0 = await adapter.fetchPull(opts.url);

  let config: KissReviewConfig = { ...(opts.configOverride ?? {}) };
  if (opts.fetchHeadFile) {
    for (const path of CONFIG_PATHS) {
      const raw = await opts.fetchHeadFile(ctx0, path);
      if (raw) {
        config = { ...parseKissReviewConfig(raw), ...opts.configOverride };
        break;
      }
    }
  }

  const dryRun =
    opts.dryRun === true ||
    config.dry_run === true;

  const idemKey = reviewIdempotencyKey(ctx0.owner, ctx0.repo, ctx0.number, ctx0.headSha);
  if (opts.idempotency && !dryRun) {
    const prev = await opts.idempotency.get(idemKey);
    if (prev) {
      return { skipped: true, reason: `already reviewed ${ctx0.headSha.slice(0, 12)}`, config };
    }
  }

  let ctx = ctx0;
  const filteredFiles = filterPathsByConfig(ctx.files, config);
  ctx = filterChangedFiles(ctx, filteredFiles);

  if (config.related_files !== false && opts.fetchHeadFile) {
    ctx = await enrichRelatedFiles(ctx, (path) => opts.fetchHeadFile!(ctx, path));
  }

  const prompt = resolveReviewPrompt(opts.prompt);
  const message = buildReviewMessage(ctx, prompt);

  const jury = opts.jury?.length ? opts.jury : config.jury;
  let review: ReviewResult;
  if (jury?.length && opts.runnerFactory) {
    const parts = await Promise.all(
      jury.map(async (spec) => {
        const r = opts.runnerFactory!(spec);
        return r.review(message);
      }),
    );
    review = mergeJuryReviews(parts);
  } else if (jury?.length && jury.length > 1) {
    // same runner repeated is useless; require factory
    review = await opts.runner.review(message);
  } else {
    review = await opts.runner.review(message);
  }

  if (config.min_severity) {
    review = {
      ...review,
      findings: review.findings.filter((f) => severityAtLeast(config.min_severity, f.severity)),
    };
  }

  const hunks = buildHunkIndex(ctx.files);
  review = {
    ...review,
    findings: filterFindingsToHunks(review.findings, hunks),
  };

  const posted = await adapter.postReview(ctx, review, {
    dryRun,
    requestChangesOnError: config.request_changes_on_error === true,
    createCheckRun: config.create_check_run !== false && ctx.forge === "github",
  });

  if (opts.idempotency && !dryRun && !posted.dryRun) {
    await opts.idempotency.put(idemKey, new Date().toISOString());
  }

  return { skipped: false, ctx, review, posted, config };
}
