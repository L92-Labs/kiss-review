import { describe, expect, it } from "vitest";
import { pullUrlFromGithubEvent, verifyGithubSignature } from "./github-webhook.js";

describe("github webhook", () => {
  it("accepts valid HMAC", async () => {
    const body = '{"action":"opened"}';
    const secret = "test-secret";
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
    await expect(verifyGithubSignature(body, `sha256=${hex}`, secret)).resolves.toBe(true);
    await expect(verifyGithubSignature(body, "sha256=deadbeef", secret)).resolves.toBe(false);
  });

  it("extracts PR URL for interesting actions", () => {
    expect(
      pullUrlFromGithubEvent({
        action: "opened",
        pull_request: { html_url: "https://github.com/a/b/pull/1", draft: false },
      }),
    ).toBe("https://github.com/a/b/pull/1");

    expect(
      pullUrlFromGithubEvent({
        action: "opened",
        pull_request: { html_url: "https://github.com/a/b/pull/1", draft: true },
      }),
    ).toBeNull();

    expect(
      pullUrlFromGithubEvent({
        action: "closed",
        pull_request: { html_url: "https://github.com/a/b/pull/1", draft: false },
      }),
    ).toBeNull();
  });
});
