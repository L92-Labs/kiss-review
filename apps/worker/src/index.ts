import { pullUrlFromGithubEvent, verifyGithubSignature, type GithubPullRequestEvent } from "./github-webhook.js";
import { runReviewJob } from "./review.js";
import type { ReviewJob, WorkerEnv } from "./model.js";

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/healthz") {
      return Response.json({ ok: true, service: "kiss-review-worker" });
    }

    if (request.method === "POST" && url.pathname === "/webhooks/github") {
      return handleGithubWebhook(request, env);
    }

    if (request.method === "POST" && url.pathname === "/webhooks/gitlab") {
      return handleGitlabWebhook(request, env);
    }

    if (request.method === "POST" && url.pathname === "/review") {
      if (!authorizeManual(request, env)) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const body = (await request.json()) as { url?: string; dryRun?: boolean };
      if (!body.url) return Response.json({ error: "url required" }, { status: 400 });
      const result = await runReviewJob(env, {
        url: body.url,
        deliveryId: `manual-${crypto.randomUUID()}`,
        dryRun: body.dryRun,
      });
      return Response.json(result);
    }

    return Response.json({ error: "not found" }, { status: 404 });
  },

  async queue(batch: MessageBatch<ReviewJob>, env: WorkerEnv): Promise<void> {
    for (const msg of batch.messages) {
      try {
        const result = await runReviewJob(env, msg.body);
        console.log("review_done", msg.body.deliveryId, result);
        msg.ack();
      } catch (err) {
        console.error("review_failed", msg.body.deliveryId, err);
        msg.retry();
      }
    }
  },
};

function authorizeManual(request: Request, env: WorkerEnv): boolean {
  if (!env.REVIEW_API_TOKEN) return false;
  const auth = request.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const header = request.headers.get("x-kiss-review-token") ?? "";
  return bearer === env.REVIEW_API_TOKEN || header === env.REVIEW_API_TOKEN;
}

async function handleGithubWebhook(request: Request, env: WorkerEnv): Promise<Response> {
  const raw = await request.text();
  const ok = await verifyGithubSignature(raw, request.headers.get("x-hub-signature-256"), env.GITHUB_WEBHOOK_SECRET);
  if (!ok) return Response.json({ error: "invalid signature" }, { status: 401 });

  const eventName = request.headers.get("x-github-event") ?? "";
  const deliveryId = request.headers.get("x-github-delivery") ?? crypto.randomUUID();

  if (eventName !== "pull_request") {
    return Response.json({ ok: true, ignored: true, reason: "not pull_request" });
  }

  let event: GithubPullRequestEvent;
  try {
    event = JSON.parse(raw) as GithubPullRequestEvent;
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }

  const prUrl = pullUrlFromGithubEvent(event);
  if (!prUrl) {
    return Response.json({ ok: true, ignored: true, reason: "action or draft" });
  }

  const job: ReviewJob = { url: prUrl, deliveryId };
  await env.REVIEW_QUEUE.send(job);
  return Response.json({ ok: true, queued: true, deliveryId, url: prUrl }, { status: 202 });
}

async function handleGitlabWebhook(request: Request, env: WorkerEnv): Promise<Response> {
  const token = request.headers.get("x-gitlab-token") ?? "";
  const expected = env.GITHUB_WEBHOOK_SECRET; // reuse secret or set same value
  if (!expected || token !== expected) {
    return Response.json({ error: "invalid token" }, { status: 401 });
  }
  const raw = await request.text();
  let body: {
    object_kind?: string;
    object_attributes?: { url?: string; action?: string; draft?: boolean; work_in_progress?: boolean };
  };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }
  if (body.object_kind !== "merge_request") {
    return Response.json({ ok: true, ignored: true });
  }
  const attrs = body.object_attributes;
  const action = attrs?.action ?? "";
  if (!["open", "update", "reopen"].includes(action)) {
    return Response.json({ ok: true, ignored: true, reason: "action" });
  }
  if (attrs?.draft || attrs?.work_in_progress) {
    return Response.json({ ok: true, ignored: true, reason: "draft" });
  }
  const mrUrl = attrs?.url;
  if (!mrUrl) return Response.json({ error: "missing url" }, { status: 400 });
  const deliveryId = request.headers.get("x-gitlab-event-uuid") ?? crypto.randomUUID();
  await env.REVIEW_QUEUE.send({ url: mrUrl, deliveryId });
  return Response.json({ ok: true, queued: true, deliveryId, url: mrUrl }, { status: 202 });
}
