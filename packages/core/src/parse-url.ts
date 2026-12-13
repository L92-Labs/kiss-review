import type { ParsedPullUrl } from "./types.js";

const GITHUB =
  /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?(?:[?#].*)?$/i;

const GITLAB =
  /^https?:\/\/([^/]+)\/(.+?)\/-\/merge_requests\/(\d+)\/?(?:[?#].*)?$/i;

const GITLOB_WEB =
  /^https?:\/\/([^/]*gitlob[^/]*)\/([^/]+)\/([^/]+)\/(?:pulls|pull)\/(\d+)\/?(?:[?#].*)?$/i;

const GITLOB_API =
  /^https?:\/\/([^/]*gitlob[^/]*)\/v1\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/?(?:[?#].*)?$/i;

/**
 * Parse a PR/MR URL into forge + coordinates.
 * GitLab matches any host with `/-/merge_requests/N`.
 * GitLob matches hosts containing "gitlob".
 */
export function parsePullUrl(raw: string): ParsedPullUrl {
  const url = raw.trim();

  const gh = url.match(GITHUB);
  if (gh) {
    return { forge: "github", owner: gh[1], repo: gh[2].replace(/\.git$/, ""), number: Number(gh[3]) };
  }

  const lobApi = url.match(GITLOB_API);
  if (lobApi) {
    return {
      forge: "gitlob",
      host: lobApi[1],
      origin: `https://${lobApi[1]}`,
      owner: lobApi[2],
      repo: lobApi[3],
      number: Number(lobApi[4]),
    };
  }

  const lob = url.match(GITLOB_WEB);
  if (lob) {
    return {
      forge: "gitlob",
      host: lob[1],
      origin: `https://${lob[1]}`,
      owner: lob[2],
      repo: lob[3],
      number: Number(lob[4]),
    };
  }

  const gl = url.match(GITLAB);
  if (gl) {
    const host = gl[1];
    if (/gitlob/i.test(host)) {
      throw new Error(`Ambiguous URL host ${host}; use a GitLob pulls URL`);
    }
    return {
      forge: "gitlab",
      host,
      origin: `https://${host}`,
      owner: gl[2],
      repo: gl[2].split("/").pop() ?? gl[2],
      number: Number(gl[3]),
    };
  }

  throw new Error(
    `Unrecognized pull URL (supported: github.com/.../pull/N, */-/merge_requests/N, *gitlob*/.../pulls/N): ${raw}`,
  );
}
