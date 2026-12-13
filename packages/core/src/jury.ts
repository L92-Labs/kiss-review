import type { Finding, ReviewResult, Severity } from "./types.js";

const RANK: Record<Severity, number> = { info: 0, warning: 1, error: 2 };

function findingKey(f: Finding): string {
  const line = f.line ?? 0;
  return `${f.path.toLowerCase()}|${line}|${f.title.trim().toLowerCase()}`;
}

/**
 * Merge parallel model reviews: dedupe by path+line+title, keep highest severity,
 * append alternate rationales when bodies differ.
 */
export function mergeJuryReviews(reviews: ReviewResult[]): ReviewResult {
  if (reviews.length === 0) {
    return { summary: "No jury reviews produced.", findings: [] };
  }
  if (reviews.length === 1) return reviews[0];

  const map = new Map<string, Finding>();
  for (const rev of reviews) {
    for (const f of rev.findings) {
      const key = findingKey(f);
      const prev = map.get(key);
      if (!prev) {
        map.set(key, { ...f });
        continue;
      }
      if (RANK[f.severity] > RANK[prev.severity]) {
        const body =
          f.body.trim() === prev.body.trim()
            ? f.body
            : `${f.body}\n\n---\n_Also noted:_\n${prev.body}`;
        map.set(key, { ...f, body });
      } else if (f.body.trim() && f.body.trim() !== prev.body.trim()) {
        map.set(key, {
          ...prev,
          body: `${prev.body}\n\n---\n_Also noted:_\n${f.body}`,
        });
      }
    }
  }

  const findings = [...map.values()].sort((a, b) => {
    const s = RANK[b.severity] - RANK[a.severity];
    if (s !== 0) return s;
    return a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0);
  });

  const summary = [
    `Jury of ${reviews.length} models — ${findings.length} unique finding(s).`,
    ...reviews.map((r, i) => `Model ${i + 1}: ${r.summary}`),
  ].join("\n\n");

  return { summary, findings };
}
