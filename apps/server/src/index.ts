#!/usr/bin/env node
/**
 * Minimal HTTP server: GitHub webhook + authenticated /review.
 * For VPS/Docker when you do not want Cloudflare Workers.
 *
 * Env: PORT, GITHUB_TOKEN, GITHUB_WEBHOOK_SECRET, REVIEW_API_TOKEN,
 *      REVIEW_BACKEND=openai-compat|…, OPENAI_COMPAT_*, REVIEW_MODEL, REVIEW_JURY
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  createHttpChatRunner,
  fetchGithubFileContent,
  injectProcessEnv,
  memoryIdempotencyStore,
  openaiCompatFromEnv,
  parseJuryList,
  runReviewPipeline,
  type ReviewRunner,
} from "@kiss-review/core";
import { createHmac, timingSafeEqual } from "node:crypto";

const port = Number(process.env.PORT ?? 8788);
const idem = memoryIdempotencyStore();

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function verifyGithub(raw: string, sig: string | undefined, secret: string): boolean {
  if (!sig?.startsWith("sha256=")) return false;
  const ours = createHmac("sha256", secret).update(raw).digest("hex");
  const theirs = sig.slice(7);
  try {
    return timingSafeEqual(Buffer.from(ours), Buffer.from(theirs));
  } catch {
    return false;
  }
}

function runner(): ReviewRunner {
  const backend = (process.env.REVIEW_BACKEND ?? "openai-compat").toLowerCase();
  const model = process.env.REVIEW_MODEL ?? "gpt-4o-mini";
  if (backend === "openai-compat" || backend === "ai-gateway") {
    const base =
      process.env.OPENAI_COMPAT_BASE_URL ??
      process.env.AI_GATEWAY_BASE_URL ??
      "";
    const key = process.env.OPENAI_COMPAT_API_KEY ?? process.env.AI_GATEWAY_TOKEN ?? "";
    if (!base || !key) throw new Error("Need OPENAI_COMPAT_* or AI_GATEWAY_*");
    return createHttpChatRunner({
      backend: openaiCompatFromEnv({ baseUrl: base, apiKey: key, model }),
    });
  }
  throw new Error(`Unsupported REVIEW_BACKEND for server: ${backend} (use openai-compat)`);
}

function runnerFactory(spec: { provider?: string; model: string }): ReviewRunner {
  const model = spec.model;
  const base =
    process.env.OPENAI_COMPAT_BASE_URL ?? process.env.AI_GATEWAY_BASE_URL ?? "";
  const key = process.env.OPENAI_COMPAT_API_KEY ?? process.env.AI_GATEWAY_TOKEN ?? "";
  return createHttpChatRunner({
    backend: openaiCompatFromEnv({ baseUrl: base, apiKey: key, model }),
  });
}

async function doReview(url: string, dryRun?: boolean) {
  injectProcessEnv({
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    GH_TOKEN: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN,
  });
  const jury = process.env.REVIEW_JURY ? parseJuryList(process.env.REVIEW_JURY) : undefined;
  return runReviewPipeline({
    url,
    runner: runner(),
    runnerFactory,
    jury,
    dryRun,
    idempotency: idem,
    fetchHeadFile: async (ctx, path) => {
      if (ctx.forge !== "github") return null;
      return fetchGithubFileContent(ctx.owner, ctx.repo, path, ctx.headSha);
    },
  });
}

const server = createServer(async (req, res) => {
  try {
    await handle(req, res);
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
});

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  if (req.method === "GET" && url.pathname === "/healthz") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "kiss-review-server" }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/webhooks/github") {
    const raw = await readBody(req);
    const secret = process.env.GITHUB_WEBHOOK_SECRET ?? "";
    if (!verifyGithub(raw, req.headers["x-hub-signature-256"] as string | undefined, secret)) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid signature" }));
      return;
    }
    const event = req.headers["x-github-event"];
    if (event !== "pull_request") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, ignored: true }));
      return;
    }
    const body = JSON.parse(raw) as {
      action?: string;
      pull_request?: { html_url?: string; draft?: boolean };
    };
    const interesting = ["opened", "synchronize", "reopened", "ready_for_review"];
    if (!interesting.includes(body.action ?? "") || body.pull_request?.draft) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, ignored: true }));
      return;
    }
    const prUrl = body.pull_request?.html_url;
    if (!prUrl) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "missing pr url" }));
      return;
    }
    // sync review (simple server; use Worker queue for scale)
    const result = await doReview(prUrl);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
    return;
  }

  if (req.method === "POST" && url.pathname === "/review") {
    const token = process.env.REVIEW_API_TOKEN ?? "";
    const auth = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    const header = String(req.headers["x-kiss-review-token"] ?? "");
    if (!token || (auth !== token && header !== token)) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const raw = await readBody(req);
    const body = JSON.parse(raw || "{}") as { url?: string; dryRun?: boolean };
    if (!body.url) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "url required" }));
      return;
    }
    const result = await doReview(body.url, body.dryRun);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
    return;
  }

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
}

server.listen(port, () => {
  process.stderr.write(`kiss-review-server listening on :${port}\n`);
});
