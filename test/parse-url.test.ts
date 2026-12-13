import { describe, expect, it } from "vitest";
import { parsePullUrl } from "@kiss-review/core";

describe("parsePullUrl", () => {
  it("parses GitHub", () => {
    expect(parsePullUrl("https://github.com/acme/widget/pull/42")).toEqual({
      forge: "github",
      owner: "acme",
      repo: "widget",
      number: 42,
    });
  });

  it("parses GitLab nested groups", () => {
    const p = parsePullUrl("https://gitlab.com/group/sub/proj/-/merge_requests/7");
    expect(p.forge).toBe("gitlab");
    expect(p.host).toBe("gitlab.com");
    expect(p.number).toBe(7);
    expect(p.owner).toBe("group/sub/proj");
  });

  it("parses GitLob web URL", () => {
    const p = parsePullUrl("https://gitlob-web.example.com/acme/app/pulls/3");
    expect(p.forge).toBe("gitlob");
    expect(p.owner).toBe("acme");
    expect(p.repo).toBe("app");
    expect(p.number).toBe(3);
  });

  it("parses GitLob API URL", () => {
    const p = parsePullUrl("https://gitlob-api.example.com/v1/repos/acme/app/pulls/9");
    expect(p.forge).toBe("gitlob");
    expect(p.number).toBe(9);
  });

  it("rejects junk", () => {
    expect(() => parsePullUrl("https://example.com/foo")).toThrow(/Unrecognized/);
  });
});
