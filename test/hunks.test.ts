import { describe, expect, it } from "vitest";
import { filterFindingsToHunks, newFileLinesFromPatch } from "@kiss-review/core";

describe("hunks", () => {
  it("extracts new-file lines from a patch", () => {
    const patch = [
      "@@ -1,3 +1,4 @@",
      " keep",
      "-old",
      "+new1",
      "+new2",
      " keep2",
    ].join("\n");
    const lines = newFileLinesFromPatch(patch);
    expect(lines.has(1)).toBe(true); // keep
    expect(lines.has(2)).toBe(true); // new1
    expect(lines.has(3)).toBe(true); // new2
    expect(lines.has(4)).toBe(true); // keep2
  });

  it("filters findings outside hunks", () => {
    const hunks = new Map([["a.ts", new Set([10, 11])]]);
    const out = filterFindingsToHunks(
      [
        { path: "a.ts", line: 10, severity: "error", title: "ok", body: "b" },
        { path: "a.ts", line: 99, severity: "error", title: "bad", body: "b" },
        { path: "a.ts", severity: "info", title: "file", body: "b" },
      ],
      hunks,
    );
    expect(out.map((f) => f.title)).toEqual(["ok", "file"]);
  });
});
