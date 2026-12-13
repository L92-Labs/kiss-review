/** Verify GitHub webhook HMAC-SHA256 signature. */
export async function verifyGithubSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const their = signatureHeader.slice("sha256=".length);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const ours = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(ours, their);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

export interface GithubPullRequestEvent {
  action: string;
  pull_request?: {
    html_url?: string;
    number?: number;
    draft?: boolean;
  };
  repository?: {
    full_name?: string;
  };
}

const INTERESTING = new Set(["opened", "synchronize", "reopened", "ready_for_review"]);

/** Return PR URL to review, or null if this delivery should be ignored. */
export function pullUrlFromGithubEvent(event: GithubPullRequestEvent): string | null {
  if (!INTERESTING.has(event.action)) return null;
  const pr = event.pull_request;
  if (!pr?.html_url || pr.draft) return null;
  return pr.html_url;
}
