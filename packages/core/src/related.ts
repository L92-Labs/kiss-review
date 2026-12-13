import type { ChangedFile, PullContext } from "./types.js";

/** Candidate related paths for a changed file (tests / siblings). */
export function relatedPathCandidates(path: string): string[] {
  const out: string[] = [];
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash) : "";
  const base = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = base.lastIndexOf(".");
  const stem = dot >= 0 ? base.slice(0, dot) : base;
  const ext = dot >= 0 ? base.slice(dot) : "";

  const prefix = dir ? `${dir}/` : "";
  out.push(`${prefix}${stem}.test${ext}`);
  out.push(`${prefix}${stem}.spec${ext}`);
  out.push(`${prefix}${stem}_test${ext}`);
  out.push(`${prefix}__tests__/${base}`);
  if (ext === ".ts" || ext === ".tsx" || ext === ".js" || ext === ".jsx") {
    out.push(`${prefix}${stem}.test.ts`);
    out.push(`${prefix}${stem}.test.tsx`);
  }
  if (ext === ".go") out.push(`${prefix}${stem}_test.go`);
  if (ext === ".py") {
    out.push(`${prefix}test_${stem}.py`);
    out.push(`${prefix}${stem}_test.py`);
  }
  return [...new Set(out)].filter((p) => p !== path);
}

export type FetchFileContent = (path: string) => Promise<string | null>;

/**
 * Attach related-file contents onto the context for the review prompt
 * (stored as synthetic instructions entries under related:…).
 */
export async function enrichRelatedFiles(
  ctx: PullContext,
  fetchContent: FetchFileContent,
  limit = 12,
): Promise<PullContext> {
  const changed = new Set(ctx.files.map((f) => f.path));
  const candidates: string[] = [];
  for (const f of ctx.files) {
    if (f.status === "removed") continue;
    for (const c of relatedPathCandidates(f.path)) {
      if (!changed.has(c)) candidates.push(c);
    }
  }
  const unique = [...new Set(candidates)].slice(0, limit * 2);
  const related: PullContext["instructions"] = [];
  for (const path of unique) {
    if (related.length >= limit) break;
    try {
      const content = await fetchContent(path);
      if (content) related.push({ path: `related:${path}`, content });
    } catch {
      // ignore
    }
  }
  if (!related.length) return ctx;
  return {
    ...ctx,
    instructions: [...ctx.instructions, ...related],
  };
}

export function filterChangedFiles(ctx: PullContext, files: ChangedFile[]): PullContext {
  const keep = new Set(files.map((f) => f.path));
  return {
    ...ctx,
    files,
    // keep full diff; model still sees path filter via file list
    // (diff filtering would be nicer later)
  };
}
