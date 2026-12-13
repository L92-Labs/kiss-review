import { describe, expect, it } from "vitest";
import { mergeJuryReviews, parseKissReviewConfig, parseJuryList } from "@kiss-review/core";

describe("jury", () => {
  it("dedupes by path/line/title and keeps higher severity", () => {
    const merged = mergeJuryReviews([
      {
        summary: "A",
        findings: [
          { path: "a.ts", line: 1, severity: "warning", title: "null", body: "from A" },
        ],
      },
      {
        summary: "B",
        findings: [
          { path: "a.ts", line: 1, severity: "error", title: "null", body: "from B" },
          { path: "b.ts", severity: "info", title: "nit", body: "x" },
        ],
      },
    ]);
    expect(merged.findings).toHaveLength(2);
    const nullFinding = merged.findings.find((f) => f.title === "null")!;
    expect(nullFinding.severity).toBe("error");
    expect(nullFinding.body).toContain("from B");
    expect(merged.summary).toContain("Jury of 2");
  });

  it("parses jury CSV", () => {
    expect(parseJuryList("anthropic/sonnet,zai/glm")).toEqual([
      { provider: "anthropic", model: "sonnet" },
      { provider: "zai", model: "glm" },
    ]);
  });
});

describe("config", () => {
  it("parses JSON config", () => {
    const c = parseKissReviewConfig(
      JSON.stringify({
        min_severity: "warning",
        request_changes_on_error: true,
        jury: [{ provider: "openai", model: "gpt-4o" }],
      }),
    );
    expect(c.min_severity).toBe("warning");
    expect(c.request_changes_on_error).toBe(true);
    expect(c.jury?.[0].model).toBe("gpt-4o");
  });

  it("parses simple YAML", () => {
    const c = parseKissReviewConfig(`
min_severity: error
dry_run: true
create_check_run: true
`);
    expect(c.min_severity).toBe("error");
    expect(c.dry_run).toBe(true);
    expect(c.create_check_run).toBe(true);
  });
});
