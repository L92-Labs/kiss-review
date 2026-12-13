import { parseReviewOutput } from "../findings.js";
import type { ReviewResult } from "../types.js";
import type { ReviewRunner } from "./types.js";

export type ChatBackend =
  | {
      kind: "openai-compat";
      /** Full chat completions URL. */
      url: string;
      apiKey: string;
      model: string;
      /** Extra headers (e.g. cf-aig-authorization already in apiKey as Bearer). */
      headers?: Record<string, string>;
    }
  | {
      kind: "workers-ai";
      /** Workers AI run binding. */
      ai: { run: (model: string, input: unknown) => Promise<unknown> };
      model: string;
    };

export interface HttpChatRunnerOptions {
  backend: ChatBackend;
  temperature?: number;
}

/**
 * One-shot chat completion → findings JSON.
 * Used on Cloudflare (AI Gateway / Workers AI) and as a local alternative to Pi.
 */
export function createHttpChatRunner(opts: HttpChatRunnerOptions): ReviewRunner {
  return {
    name: opts.backend.kind,
    async review(message: string): Promise<ReviewResult> {
      const text = await complete(opts.backend, message, opts.temperature ?? 0);
      return parseReviewOutput(text);
    },
  };
}

async function complete(backend: ChatBackend, message: string, temperature: number): Promise<string> {
  if (backend.kind === "workers-ai") {
    const result = await backend.ai.run(backend.model, {
      messages: [
        { role: "user", content: message },
      ],
      temperature,
      max_tokens: 8192,
    });
    return extractWorkersAiText(result);
  }

  const res = await fetch(backend.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${backend.apiKey}`,
      ...backend.headers,
    },
    body: JSON.stringify({
      model: backend.model,
      temperature,
      messages: [{ role: "user", content: message }],
    }),
  });
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`chat completion ${res.status}: ${bodyText.slice(0, 500)}`);
  }
  const json = JSON.parse(bodyText) as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p === "object" && p && "text" in p ? String(p.text ?? "") : "")).join("");
  }
  throw new Error("chat completion returned no message content");
}

function extractWorkersAiText(result: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const r = result as Record<string, unknown>;
    if (typeof r.response === "string") return r.response;
    if (typeof r.result === "string") return r.result;
    if (Array.isArray(r.result)) {
      // some models return [{response: "..."}]
      const first = r.result[0] as Record<string, unknown> | undefined;
      if (first && typeof first.response === "string") return first.response;
    }
    if (r.result && typeof r.result === "object") {
      const inner = r.result as Record<string, unknown>;
      if (typeof inner.response === "string") return inner.response;
    }
  }
  throw new Error(`Workers AI returned unexpected shape: ${JSON.stringify(result).slice(0, 300)}`);
}

/**
 * Resolve an OpenAI-compat backend from env-style config.
 * Examples:
 * - AI Gateway Anthropic/OpenAI/OpenRouter unified: base + token + model
 * - Direct OpenRouter / Z.ai OpenAI-compat endpoints
 */
export function openaiCompatFromEnv(env: {
  baseUrl: string;
  apiKey: string;
  model: string;
  headers?: Record<string, string>;
}): ChatBackend {
  const base = env.baseUrl.replace(/\/$/, "");
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  return {
    kind: "openai-compat",
    url,
    apiKey: env.apiKey,
    model: env.model,
    headers: env.headers,
  };
}
