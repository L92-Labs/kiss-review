import { parsePullUrl } from "../parse-url.js";
import type { ForgeAdapter } from "../types.js";
import { githubAdapter } from "./github.js";
import { gitlabAdapter } from "./gitlab.js";
import { gitlobAdapter } from "./gitlob.js";

const adapters: Record<ForgeAdapter["name"], ForgeAdapter> = {
  github: githubAdapter,
  gitlab: gitlabAdapter,
  gitlob: gitlobAdapter,
};

export function adapterForUrl(url: string): ForgeAdapter {
  const parsed = parsePullUrl(url);
  return adapters[parsed.forge];
}

export { githubAdapter, gitlabAdapter, gitlobAdapter };
