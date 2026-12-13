#!/bin/sh
set -eu
set --
[ "${INPUT_DRY_RUN:-}" = "true" ] && set -- "$@" --dry-run
[ -n "${INPUT_MODEL:-}" ] && set -- "$@" --model "$INPUT_MODEL"
[ -n "${INPUT_PROVIDER:-}" ] && set -- "$@" --provider "$INPUT_PROVIDER"
[ -n "${INPUT_JURY:-}" ] && set -- "$@" --jury "$INPUT_JURY"
[ -n "${INPUT_FINDINGS_IN:-}" ] && set -- "$@" --findings-in "$INPUT_FINDINGS_IN"

url="${INPUT_URL:-}"
if [ -z "$url" ] && [ -n "${GITHUB_REPOSITORY:-}" ]; then
  # pull_request events: GITHUB_REF_NAME is often merge ref; prefer event payload
  if [ -f "${GITHUB_EVENT_PATH:-}" ]; then
    url=$(node -e '
      const e=require(process.env.GITHUB_EVENT_PATH);
      const n=e.pull_request&&e.pull_request.number;
      if(n) console.log(`https://github.com/${process.env.GITHUB_REPOSITORY}/pull/${n}`);
    ' 2>/dev/null || true)
  fi
fi
if [ -z "$url" ]; then
  echo "kiss-review: set inputs.url or run on pull_request" >&2
  exit 1
fi

exec node /app/apps/cli/dist/index.js "$@" --url "$url"
