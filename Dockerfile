# kiss-review CLI (+ optional server) for GitHub Actions / any host
FROM node:22.19-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/cli/package.json apps/cli/
COPY apps/server/package.json apps/server/
COPY apps/worker/package.json apps/worker/

RUN corepack enable && corepack prepare pnpm@10.18.0 --activate \
  && pnpm install --frozen-lockfile

COPY packages/core packages/core
COPY apps/cli apps/cli
COPY apps/server apps/server
COPY entrypoint-action.sh /entrypoint-action.sh

RUN pnpm --filter @kiss-review/core build \
  && pnpm --filter @kiss-review/cli build \
  && pnpm --filter @kiss-review/server build \
  && ln -sf /app/apps/cli/dist/index.js /usr/local/bin/kiss-review \
  && chmod +x /app/apps/cli/dist/index.js /entrypoint-action.sh

# Server mode uses node as the container entrypoint.
ENTRYPOINT ["node", "/app/apps/cli/dist/index.js"]
