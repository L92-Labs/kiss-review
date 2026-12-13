/** Store for "already reviewed this head SHA" skips. */
export interface IdempotencyStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export function reviewIdempotencyKey(owner: string, repo: string, number: number, headSha: string): string {
  return `kiss-review:v1:${owner}/${repo}#${number}:${headSha}`;
}

/** In-memory store (tests / single-process server). */
export function memoryIdempotencyStore(): IdempotencyStore {
  const map = new Map<string, string>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async put(key, value) {
      map.set(key, value);
    },
  };
}

/** Cloudflare KV binding shape. */
export function kvIdempotencyStore(kv: {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}): IdempotencyStore {
  return {
    get: (key) => kv.get(key),
    put: (key, value) => kv.put(key, value, { expirationTtl: 60 * 60 * 24 * 30 }),
  };
}
