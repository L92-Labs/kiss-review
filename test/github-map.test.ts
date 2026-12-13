import { describe, expect, it } from "vitest";
import { mapGithubInlineComments, type ReviewResult } from "@kiss-review/core";

describe("mapGithubInlineComments", () => {
  it("keeps only lined findings", () => {
    const review: ReviewResult = {
      summary: "s",
      findings: [
        { path: "a.ts", line: 3, severity: "warning", title: "w", body: "b" },
        { path: "b.ts", severity: "info", title: "file note", body: "b" },
      ],
    };
    const mapped = mapGithubInlineComments(review);
    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toMatchObject({ path: "a.ts", line: 3, side: "RIGHT" });
    expect(mapped[0].body).toContain("[warning]");
  });
});
