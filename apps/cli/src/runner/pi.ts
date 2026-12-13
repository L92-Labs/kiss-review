import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { parseReviewOutput, type ReviewResult, type ReviewRunner } from "@kiss-review/core";

export interface PiRunnerOptions {
  binary?: string;
  model?: string;
  provider?: string;
  extraArgs?: string[];
  cwd?: string;
  timeoutMs?: number;
}

function resolveBinary(opts: PiRunnerOptions): string {
  return opts.binary ?? process.env.KISS_REVIEW_PI ?? "pi";
}

/** Local Pi CLI runner (`pi --print --no-tools`). */
export function createPiCliRunner(opts: PiRunnerOptions = {}): ReviewRunner {
  return {
    name: "pi-cli",
    review(message: string) {
      return runPiReview(message, opts);
    },
  };
}

export async function runPiReview(message: string, opts: PiRunnerOptions = {}): Promise<ReviewResult> {
  const binary = resolveBinary(opts);
  const dir = await mkdtemp(join(tmpdir(), "kiss-review-"));
  const promptFile = join(dir, "prompt.md");
  try {
    await writeFile(promptFile, message, "utf8");

    const args: string[] = ["--print", "--no-session", "--no-tools", "-a"];
    if (opts.provider) args.push("--provider", opts.provider);
    if (opts.model ?? process.env.REVIEW_MODEL) {
      args.push("--model", opts.model ?? process.env.REVIEW_MODEL!);
    }
    if (opts.extraArgs?.length) args.push(...opts.extraArgs);
    args.push(`@${promptFile}`);

    const stdout = await execCapture(binary, args, {
      cwd: opts.cwd ?? process.cwd(),
      timeoutMs: opts.timeoutMs ?? Number(process.env.KISS_REVIEW_TIMEOUT_MS ?? 600_000),
      env: process.env,
    });
    return parseReviewOutput(stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function execCapture(
  binary: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`pi timed out after ${opts.timeoutMs}ms`));
    }, opts.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        reject(
          new Error(
            `pi binary not found (${binary}). Install from https://pi.dev or set KISS_REVIEW_PI.`,
          ),
        );
        return;
      }
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`pi exited ${code}: ${stderr.trim() || stdout.trim() || "no output"}`));
        return;
      }
      resolve(stdout);
    });
  });
}
