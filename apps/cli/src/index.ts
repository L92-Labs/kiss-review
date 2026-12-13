#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createHttpChatRunner,
  fetchGithubFileContent,
  formatSummaryMarkdown,
  openaiCompatFromEnv,
  parseJuryList,
  parsePullUrl,
  parseReviewOutput,
  runReviewPipeline,
  type IdempotencyStore,
  type JuryModelSpec,
  type ReviewResult,
  type ReviewRunner,
} from "@kiss-review/core";
import { createPiCliRunner } from "./runner/pi.js";

interface CliArgs {
  url?: string;
  dryRun: boolean;
  model?: string;
  provider?: string;
  promptPath?: string;
  findingsIn?: string;
  findingsOut?: string;
  jury?: string;
  noIdempotency: boolean;
  help: boolean;
}

function usage(): string {
  return `kiss-review — forge-agnostic PR review

Usage:
  kiss-review <pull-url> [options]

Options:
  --dry-run              Do not post comments
  --model <id>           Model (or REVIEW_MODEL)
  --provider <name>      Provider for Pi / factory
  --jury <list>          Comma list provider/model (parallel merge)
                         e.g. anthropic/sonnet,zai/glm-5.3-flash
  --prompt <path>        Override review prompt
  --findings-in <path>   Skip models; use this JSON
  --findings-out <path>  Write review JSON
  --no-idempotency       Always re-review same head SHA
  -h, --help

Runtimes: local CLI | GitHub Action (Docker) | Cloudflare Worker | apps/server
`;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { dryRun: false, help: false, noIdempotency: false };
  const rest = [...argv];
  while (rest.length) {
    const a = rest.shift()!;
    if (a === "-h" || a === "--help") args.help = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--no-idempotency") args.noIdempotency = true;
    else if (a === "--url") args.url = rest.shift();
    else if (a === "--model") args.model = rest.shift();
    else if (a === "--provider") args.provider = rest.shift();
    else if (a === "--jury") args.jury = rest.shift();
    else if (a === "--prompt") args.promptPath = rest.shift();
    else if (a === "--findings-in") args.findingsIn = rest.shift();
    else if (a === "--findings-out") args.findingsOut = rest.shift();
    else if (a.startsWith("-")) throw new Error(`Unknown flag: ${a}`);
    else if (!args.url) args.url = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }
  return args;
}

function fileIdempotencyStore(): IdempotencyStore {
  const dir = join(homedir(), ".cache", "kiss-review");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "idempotency.json");
  const load = (): Record<string, string> => {
    if (!existsSync(file)) return {};
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  };
  return {
    async get(key) {
      return load()[key] ?? null;
    },
    async put(key, value) {
      const data = load();
      data[key] = value;
      writeFileSync(file, JSON.stringify(data, null, 2));
    },
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.url) {
    process.stdout.write(usage());
    process.exit(args.help ? 0 : 1);
  }

  const url = args.url;
  const parsed = parsePullUrl(url);
  process.stderr.write(`forge=${parsed.forge} ${parsed.owner}/${parsed.repo}#${parsed.number}\n`);

  if (args.findingsIn) {
    const review = parseReviewOutput(readFileSync(args.findingsIn, "utf8"));
    const { adapterForUrl } = await import("@kiss-review/core");
    const adapter = adapterForUrl(url);
    const ctx = await adapter.fetchPull(url);
    if (args.findingsOut) {
      writeFileSync(args.findingsOut, JSON.stringify(review, null, 2) + "\n");
    }
    const posted = await adapter.postReview(ctx, review, {
      dryRun: args.dryRun,
      createCheckRun: true,
    });
    if (args.dryRun) {
      process.stdout.write(formatSummaryMarkdown(review) + "\n");
    }
    process.stdout.write(JSON.stringify({ ok: true, ...posted, findings: review.findings.length }) + "\n");
    return;
  }

  const juryEnv = process.env.REVIEW_JURY?.trim();
  const jury: JuryModelSpec[] | undefined = args.jury
    ? parseJuryList(args.jury)
    : juryEnv
      ? parseJuryList(juryEnv)
      : undefined;

  const makeRunner = (spec?: JuryModelSpec): ReviewRunner => {
    const backend = (process.env.REVIEW_BACKEND ?? "pi").toLowerCase();
    const model = spec?.model ?? args.model ?? process.env.REVIEW_MODEL;
    const provider = spec?.provider ?? args.provider;
    if (backend === "openai-compat" || backend === "ai-gateway") {
      const base =
        process.env.OPENAI_COMPAT_BASE_URL ?? process.env.AI_GATEWAY_BASE_URL ?? "";
      const key =
        process.env.OPENAI_COMPAT_API_KEY ?? process.env.AI_GATEWAY_TOKEN ?? "";
      if (!base || !key || !model) {
        throw new Error(
          "REVIEW_BACKEND=openai-compat|ai-gateway needs base URL, API key, and model",
        );
      }
      return createHttpChatRunner({
        backend: openaiCompatFromEnv({ baseUrl: base, apiKey: key, model }),
      });
    }
    return createPiCliRunner({ provider, model });
  };

  const result = await runReviewPipeline({
    url,
    runner: makeRunner(),
    runnerFactory: (spec) => makeRunner(spec),
    jury,
    dryRun: args.dryRun,
    prompt: args.promptPath ? readFileSync(args.promptPath, "utf8") : undefined,
    idempotency: args.noIdempotency ? undefined : fileIdempotencyStore(),
    fetchHeadFile: async (ctx, path) => {
      if (ctx.forge !== "github") return null;
      return fetchGithubFileContent(ctx.owner, ctx.repo, path, ctx.headSha);
    },
    configOverride: {
      provider: args.provider,
      model: args.model,
    },
  });

  if (result.skipped) {
    process.stderr.write(`skipped: ${result.reason}\n`);
    process.stdout.write(JSON.stringify({ ok: true, skipped: true, reason: result.reason }) + "\n");
    return;
  }

  const review = result.review as ReviewResult;
  if (args.findingsOut) {
    writeFileSync(args.findingsOut, JSON.stringify(review, null, 2) + "\n");
  }

  process.stderr.write(
    `review: findings=${review.findings.length} dryRun=${result.posted?.dryRun} jury=${jury?.length ?? 1}\n`,
  );

  if (result.posted?.dryRun) {
    process.stdout.write(formatSummaryMarkdown(review) + "\n");
    process.stdout.write("\n--- JSON ---\n");
    process.stdout.write(JSON.stringify(review, null, 2) + "\n");
  }

  process.stdout.write(
    JSON.stringify({
      ok: true,
      ...result.posted,
      findings: review.findings.length,
      config: result.config,
    }) + "\n",
  );
}

main().catch((err) => {
  process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
