import type { PullContext } from "./types.js";
import { DEFAULT_REVIEW_PROMPT } from "./prompt.js";

const MAX_DIFF_CHARS = 200_000;
const MAX_FILE_CONTENT = 40_000;
const MAX_INSTRUCTION = 20_000;

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n\n…[truncated ${s.length - max} chars]`;
}

/** Resolve the review prompt text (override string wins; else default). */
export function resolveReviewPrompt(override?: string): string {
  if (override?.trim()) return override.trim();
  return DEFAULT_REVIEW_PROMPT.trim();
}

/** Build the user message fed to the review model. */
export function buildReviewMessage(ctx: PullContext, prompt: string): string {
  const parts: string[] = [
    prompt.trim(),
    "",
    "---",
    "",
    `# Pull request`,
    "",
    `- Forge: ${ctx.forge}`,
    `- URL: ${ctx.url}`,
    `- Title: ${ctx.title}`,
    `- ${ctx.owner}/${ctx.repo}#${ctx.number}`,
    `- Base: ${ctx.baseRef} (${ctx.baseSha.slice(0, 12)})`,
    `- Head: ${ctx.headRef} (${ctx.headSha.slice(0, 12)})`,
    "",
  ];

  if (ctx.body.trim()) {
    parts.push("## Description", "", truncate(ctx.body.trim(), 8_000), "");
  }

  if (ctx.instructions.length) {
    parts.push("## Project review instructions", "");
    for (const inst of ctx.instructions) {
      parts.push(`### ${inst.path}`, "", truncate(inst.content, MAX_INSTRUCTION), "");
    }
  }

  parts.push("## Changed files", "");
  for (const f of ctx.files) {
    parts.push(`- ${f.status}: ${f.path}`);
  }
  parts.push("");

  parts.push("## Diff", "", "```diff", truncate(ctx.diff, MAX_DIFF_CHARS), "```", "");

  const withContent = ctx.files.filter((f) => f.content && f.status !== "removed");
  if (withContent.length) {
    parts.push("## File contents (head)", "");
    for (const f of withContent.slice(0, 20)) {
      parts.push(`### ${f.path}`, "", "```", truncate(f.content!, MAX_FILE_CONTENT), "```", "");
    }
  }

  parts.push(
    "Respond with a single JSON object only (optionally inside a ```json fence), matching the schema in the prompt.",
  );
  return parts.join("\n");
}
