# kiss-review

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Review pull requests on GitHub, GitLab, and GitLob. Run one model or merge findings from several models into a single review.

![CLI options for running a pull request review](docs/images/kiss-review.svg)

| Runtime | How |
|---------|-----|
| **Local CLI** | `pnpm review <pr-url>` (Pi or an OpenAI-compatible endpoint) |
| **GitHub Action** | Docker image via [`action.yml`](action.yml) |
| **Cloudflare Worker** | Webhook → Queue → AI Gateway / Workers AI |
| **Node.js server** | `apps/server` for GitHub webhooks and manual reviews |

GitHub reviews support repository settings in `.kiss-review.yml`, related-file context, check runs, and `REQUEST_CHANGES` when a review finds errors. Inline comments are limited to changed lines. Repeated deliveries for the same pull request head can be skipped.

```
PR URL / webhook / Action
  → adapters (GitHub / GitLab / GitLob)
  → config + related files + context pack
  → Pi  |  AI Gateway  |  Workers AI  |  OpenAI-compat
  → jury merge → hunk filter → comments + check run
```

## Quick start

Use Node.js 24 and pnpm 10.18.0 to match the Docker image. The local CLI and server support Node.js 22.19 or newer. For Pi runs, install [Pi](https://pi.dev) and configure your chosen provider.

```bash
git clone https://github.com/L92-Labs/kiss-review.git
cd kiss-review
pnpm install --frozen-lockfile
pnpm build

export GH_TOKEN=…
# Pi (default):
pnpm review --dry-run --provider anthropic --model sonnet \
  https://github.com/OWNER/REPO/pull/123

# Jury:
pnpm review --dry-run --jury anthropic/sonnet,zai/glm-5.3-flash \
  https://github.com/OWNER/REPO/pull/123

# Without Pi (CI / Action): OpenAI-compat or AI Gateway
export REVIEW_BACKEND=openai-compat
export OPENAI_COMPAT_BASE_URL=https://openrouter.ai/api/v1
export OPENAI_COMPAT_API_KEY=…
export REVIEW_MODEL=anthropic/claude-sonnet-4.5
pnpm review --dry-run https://github.com/OWNER/REPO/pull/123
```

Dry runs fetch the pull request and call the selected model, then print the review locally. For GitLab, set `GITLAB_TOKEN`. For GitLob, set `GITLOB_TOKEN` and `GITLOB_HOST` to your GitLob API host.

## Repo config (`.kiss-review.yml`)

For GitHub, the configuration is loaded from the pull request head. See [the example repository config](examples/kiss-review.yml).

## GitHub Action (Docker)

```yaml
# .github/workflows/kiss-review.yml
- uses: L92-Labs/kiss-review@main
  env:
    GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
    REVIEW_BACKEND: openai-compat
    OPENAI_COMPAT_BASE_URL: ${{ vars.OPENAI_COMPAT_BASE_URL }}
    OPENAI_COMPAT_API_KEY: ${{ secrets.OPENAI_COMPAT_API_KEY }}
    REVIEW_MODEL: ${{ vars.REVIEW_MODEL }}
  with:
    jury: ${{ vars.REVIEW_JURY }}
```

Posting reviews requires `pull-requests: write` and `checks: write`. Use an OpenAI-compatible endpoint or pass saved findings as `findings_in`. See [the example GitHub Actions workflow](examples/github-actions.yml).

Build image locally:

```bash
docker build -t kiss-review .
docker run --rm -e GH_TOKEN -e REVIEW_BACKEND=openai-compat \
  -e OPENAI_COMPAT_BASE_URL -e OPENAI_COMPAT_API_KEY -e REVIEW_MODEL \
  kiss-review --dry-run https://github.com/OWNER/REPO/pull/123
```

## Cloudflare Worker (webhook)

```bash
cd apps/worker
pnpm exec wrangler queues create kiss-review
pnpm exec wrangler kv namespace create kiss-review-idempotency
# paste id into wrangler.toml [[kv_namespaces]]
pnpm exec wrangler secret put GITHUB_TOKEN
pnpm exec wrangler secret put GITHUB_WEBHOOK_SECRET
pnpm exec wrangler secret put AI_GATEWAY_TOKEN
pnpm exec wrangler secret put REVIEW_API_TOKEN
pnpm deploy
```

- GitHub webhook → `POST /webhooks/github`
- GitLab webhook → `POST /webhooks/gitlab` (token = `GITHUB_WEBHOOK_SECRET` for now)
- Manual → `POST /review` with `Authorization: Bearer <REVIEW_API_TOKEN>`

Vars: `REVIEW_BACKEND=ai-gateway|workers-ai|openai-compat`, `REVIEW_MODEL`, `REVIEW_JURY`, `AI_GATEWAY_BASE_URL`, `DRY_RUN`.

## Server (VPS)

```bash
pnpm --filter @kiss-review/server build
PORT=8788 REVIEW_API_TOKEN=… GITHUB_TOKEN=… GITHUB_WEBHOOK_SECRET=… \
  REVIEW_BACKEND=openai-compat OPENAI_COMPAT_BASE_URL=… OPENAI_COMPAT_API_KEY=… \
  REVIEW_MODEL=… node apps/server/dist/index.js
```

Or Docker: `docker run … --entrypoint node kiss-review /app/apps/server/dist/index.js`

## Model matrix

| Provider | Local Pi | Hosted runtimes |
|---|---|---|
| Claude | `--provider anthropic` | AI Gateway or OpenAI-compat |
| Codex / OpenAI | `--provider openai` | same |
| Z.ai GLM | `--provider zai` | OpenAI-compat base URL |
| OpenRouter | `--provider openrouter` | `OPENAI_COMPAT_*` → openrouter |
| AI Gateway | Pi `cloudflare-ai-gateway` | `REVIEW_BACKEND=ai-gateway` |
| Workers AI | Pi if available in the model catalog | Cloudflare Worker with `REVIEW_BACKEND=workers-ai` |

## Layout

```
packages/core   adapters, findings, jury, hunks, pipeline, config
apps/cli        kiss-review binary
apps/worker     Cloudflare webhook + queue
apps/server     Node HTTP webhook server
Dockerfile      CLI + server for Actions / hosts
action.yml      GitHub Action entry
```

## Env

See [`.env.example`](.env.example).

## Tests

```bash
pnpm build && pnpm typecheck && pnpm test
```

## License

[MIT](LICENSE)

## Container releases

Stable release tags such as `v1.2.3` trigger a build of `ghcr.io/l92-labs/kiss-review:1.2.3`. Check [published versions](https://github.com/L92-Labs/kiss-review/releases) before pulling an image.
