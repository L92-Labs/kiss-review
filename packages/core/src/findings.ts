import type { Finding, ReviewResult, Severity } from "./types.js";

const SEVERITIES = new Set<Severity>(["info", "warning", "error"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseFinding(raw: unknown, index: number): Finding {
  if (!isRecord(raw)) throw new Error(`findings[${index}] must be an object`);
  const path = raw.path;
  const title = raw.title;
  const body = raw.body;
  const severity = raw.severity;
  if (typeof path !== "string" || !path.trim()) {
    throw new Error(`findings[${index}].path must be a non-empty string`);
  }
  if (typeof title !== "string" || !title.trim()) {
    throw new Error(`findings[${index}].title must be a non-empty string`);
  }
  if (typeof body !== "string" || !body.trim()) {
    throw new Error(`findings[${index}].body must be a non-empty string`);
  }
  if (typeof severity !== "string" || !SEVERITIES.has(severity as Severity)) {
    throw new Error(`findings[${index}].severity must be info|warning|error`);
  }
  let line: number | undefined;
  if (raw.line !== undefined && raw.line !== null) {
    if (typeof raw.line !== "number" || !Number.isInteger(raw.line) || raw.line < 1) {
      throw new Error(`findings[${index}].line must be a positive integer when set`);
    }
    line = raw.line;
  }
  return {
    path: path.trim(),
    title: title.trim(),
    body: body.trim(),
    severity: severity as Severity,
    ...(line !== undefined ? { line } : {}),
  };
}

/**
 * Extract and validate a ReviewResult from agent stdout.
 * Prefers a fenced ```json block; falls back to the last JSON object in the text.
 */
export function parseReviewOutput(text: string): ReviewResult {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("empty agent output");

  const candidates: string[] = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(trimmed))) {
    candidates.push(m[1].trim());
  }
  candidates.push(trimmed);

  // Prefer the last object-looking substring if full parse fails.
  const lastBrace = trimmed.lastIndexOf("{");
  if (lastBrace >= 0) candidates.push(trimmed.slice(lastBrace));

  let lastError: Error | undefined;
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      return validateReviewResult(parsed);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw new Error(`could not parse review JSON from agent output: ${lastError?.message ?? "unknown"}`);
}

export function validateReviewResult(raw: unknown): ReviewResult {
  if (!isRecord(raw)) throw new Error("review result must be an object");
  const summary = raw.summary;
  if (typeof summary !== "string" || !summary.trim()) {
    throw new Error("summary must be a non-empty string");
  }
  if (!Array.isArray(raw.findings)) {
    throw new Error("findings must be an array");
  }
  return {
    summary: summary.trim(),
    findings: raw.findings.map((f, i) => parseFinding(f, i)),
  };
}

export function formatSummaryMarkdown(review: ReviewResult): string {
  const lines: string[] = [
    "## kiss-review",
    "",
    review.summary,
    "",
  ];
  if (review.findings.length === 0) {
    lines.push("_No inline findings._");
    return lines.join("\n");
  }
  lines.push(`### Findings (${review.findings.length})`, "");
  for (const f of review.findings) {
    const loc = f.line != null ? `${f.path}:${f.line}` : f.path;
    lines.push(`- **[${f.severity}]** ${loc} — ${f.title}`);
  }
  lines.push("", "_Posted by [kiss-review](https://github.com/L92-Labs/kiss-review)._");
  return lines.join("\n");
}
