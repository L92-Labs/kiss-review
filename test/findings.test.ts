import { describe, expect, it } from "vitest";
import { parseReviewOutput, validateReviewResult, formatSummaryMarkdown } from "@kiss-review/core";

const sample = {
  summary: "Looks mostly fine.",
  findings: [
    {
      path: "src/a.ts",
      line: 10,
      severity: "error",
      title: "null deref",
      body: "x can be null here",
    },
  ],
};

describe("findings", () => {
  it("validates a clean object", () => {
    const r = validateReviewResult(sample);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].severity).toBe("error");
  });

  it("parses fenced JSON", () => {
    const text = `Here you go:\n\`\`\`json\n${JSON.stringify(sample)}\n\`\`\`\n`;
    expect(parseReviewOutput(text).summary).toBe("Looks mostly fine.");
  });

  it("parses raw JSON", () => {
    expect(parseReviewOutput(JSON.stringify(sample)).findings[0].path).toBe("src/a.ts");
  });

  it("rejects bad severity", () => {
    expect(() =>
      validateReviewResult({
        summary: "x",
        findings: [{ path: "a", severity: "critical", title: "t", body: "b" }],
      }),
    ).toThrow(/severity/);
  });

  it("formats summary markdown", () => {
    const md = formatSummaryMarkdown(validateReviewResult(sample));
    expect(md).toContain("kiss-review");
    expect(md).toContain("src/a.ts:10");
  });
});
