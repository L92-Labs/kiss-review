import { describe, expect, it, vi } from "vitest";
import { createHttpChatRunner } from "@kiss-review/core";

describe("http-chat runner", () => {
  it("parses OpenAI-compat JSON findings", async () => {
    const findings = {
      summary: "ok",
      findings: [{ path: "a.ts", line: 1, severity: "info", title: "t", body: "b" }],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () =>
        JSON.stringify({
          choices: [{ message: { content: "```json\n" + JSON.stringify(findings) + "\n```" } }],
        }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const runner = createHttpChatRunner({
      backend: {
        kind: "openai-compat",
        url: "https://example.com/v1/chat/completions",
        apiKey: "k",
        model: "m",
      },
    });
    const result = await runner.review("prompt");
    expect(result.summary).toBe("ok");
    expect(result.findings).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});
