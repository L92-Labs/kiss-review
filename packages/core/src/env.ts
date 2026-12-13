/**
 * Inject forge/provider secrets into process.env for adapters that read env.
 * Call once at the start of a Worker request/queue handler (needs nodejs_compat).
 */
export function injectProcessEnv(vars: Record<string, string | undefined>): void {
  const g = globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
  if (!g.process) {
    (g as { process: { env: Record<string, string | undefined> } }).process = { env: {} };
  }
  if (!g.process.env) g.process.env = {};
  for (const [key, value] of Object.entries(vars)) {
    if (value !== undefined && value !== "") g.process.env[key] = value;
  }
}
