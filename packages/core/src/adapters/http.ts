export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export async function httpJson<T>(
  url: string,
  init: RequestInit & { token?: string; tokenHeader?: "bearer" | "private" | "gitlob" } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  if (init.token) {
    const mode = init.tokenHeader ?? "bearer";
    if (mode === "private") headers.set("PRIVATE-TOKEN", init.token);
    else if (mode === "gitlob") {
      headers.set("authorization", `Bearer ${init.token}`);
      const actor = process.env.GITLOB_ACTOR ?? "agent:kiss-review";
      headers.set("X-Gitlob-Actor", actor);
    } else {
      headers.set("authorization", `Bearer ${init.token}`);
    }
  }
  const { token: _t, tokenHeader: _h, ...rest } = init;
  const res = await fetch(url, { ...rest, headers });
  const text = await res.text();
  if (!res.ok) {
    throw new HttpError(res.status, `${rest.method ?? "GET"} ${url} → ${res.status}`, text.slice(0, 500));
  }
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export async function httpText(
  url: string,
  init: RequestInit & { token?: string } = {},
): Promise<string> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  const { token: _t, ...rest } = init;
  const res = await fetch(url, { ...rest, headers });
  const text = await res.text();
  if (!res.ok) {
    throw new HttpError(res.status, `${rest.method ?? "GET"} ${url} → ${res.status}`, text.slice(0, 500));
  }
  return text;
}

export function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env ${name}`);
  return v;
}
