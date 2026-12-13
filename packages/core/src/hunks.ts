import type { ChangedFile, Finding } from "./types.js";

/**
 * Parse a unified diff patch and return the set of new-file line numbers
 * that sit inside added/context hunk lines (valid GitHub RIGHT-side comments).
 */
export function newFileLinesFromPatch(patch: string | undefined): Set<number> {
  const lines = new Set<number>();
  if (!patch) return lines;
  let newLine = 0;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("@@")) {
      const m = raw.match(/@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) newLine = Number(m[1]);
      continue;
    }
    if (raw.startsWith("\\")) continue; // "\ No newline at end of file"
    if (raw.startsWith("-")) continue;
    if (raw.startsWith("+") || raw.startsWith(" ")) {
      lines.add(newLine);
      newLine += 1;
    }
  }
  return lines;
}

export function buildHunkIndex(files: ChangedFile[]): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  for (const f of files) {
    if (f.status === "removed") continue;
    map.set(f.path, newFileLinesFromPatch(f.patch));
  }
  return map;
}

/** Drop inline findings whose line is not in a diff hunk (GitHub would reject). */
export function filterFindingsToHunks(
  findings: Finding[],
  hunks: Map<string, Set<number>>,
): Finding[] {
  return findings.filter((f) => {
    if (f.line == null) return true;
    const set = hunks.get(f.path);
    if (!set || set.size === 0) return false;
    return set.has(f.line);
  });
}
