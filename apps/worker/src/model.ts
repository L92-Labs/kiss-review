import {
  createHttpChatRunner,
  openaiCompatFromEnv,
  parseJuryList,
  type JuryModelSpec,
  type ReviewRunner,
} from "@kiss-review/core";

export interface WorkerAiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

export interface WorkerEnv {
  GITHUB_TOKEN: string;
  GITHUB_WEBHOOK_SECRET: string;
  REVIEW_QUEUE: Queue;
  REVIEW_BACKEND?: string;
  REVIEW_MODEL?: string;
  REVIEW_JURY?: string;
  AI_GATEWAY_BASE_URL?: string;
  AI_GATEWAY_TOKEN?: string;
  OPENAI_COMPAT_BASE_URL?: string;
  OPENAI_COMPAT_API_KEY?: string;
  DRY_RUN?: string;
  REVIEW_API_TOKEN?: string;
  GITLAB_TOKEN?: string;
  GITLOB_TOKEN?: string;
  GITLOB_HOST?: string;
  AI?: WorkerAiBinding;
  IDEMPOTENCY?: KVNamespace;
}

export interface ReviewJob {
  url: string;
  deliveryId: string;
  dryRun?: boolean;
}

export function juryFromEnv(env: WorkerEnv): JuryModelSpec[] | undefined {
  if (!env.REVIEW_JURY?.trim()) return undefined;
  return parseJuryList(env.REVIEW_JURY);
}

export function runnerFromEnv(env: WorkerEnv, spec?: JuryModelSpec): ReviewRunner {
  const backend = (env.REVIEW_BACKEND ?? "ai-gateway").toLowerCase();
  const model = spec?.model ?? env.REVIEW_MODEL ?? "@cf/meta/llama-3.1-8b-instruct";

  if (backend === "workers-ai") {
    if (!env.AI) throw new Error("REVIEW_BACKEND=workers-ai requires AI binding");
    return createHttpChatRunner({
      backend: { kind: "workers-ai", ai: env.AI, model },
    });
  }

  if (backend === "ai-gateway") {
    const base = env.AI_GATEWAY_BASE_URL;
    const token = env.AI_GATEWAY_TOKEN;
    if (!base || !token) {
      throw new Error("ai-gateway requires AI_GATEWAY_BASE_URL and AI_GATEWAY_TOKEN");
    }
    return createHttpChatRunner({
      backend: openaiCompatFromEnv({ baseUrl: base, apiKey: token, model }),
    });
  }

  if (backend === "openai-compat") {
    const base = env.OPENAI_COMPAT_BASE_URL;
    const key = env.OPENAI_COMPAT_API_KEY;
    if (!base || !key) {
      throw new Error("openai-compat requires OPENAI_COMPAT_BASE_URL and OPENAI_COMPAT_API_KEY");
    }
    return createHttpChatRunner({
      backend: openaiCompatFromEnv({ baseUrl: base, apiKey: key, model }),
    });
  }

  throw new Error(`Unknown REVIEW_BACKEND: ${backend}`);
}
