import type { Severity } from "./types.js";

export interface JuryModelSpec {
  provider?: string;
  model: string;
}

export interface KissReviewConfig {
  provider?: string;
  model?: string;
  /** Parallel models; findings merged/deduped. */
  jury?: JuryModelSpec[];
  paths?: {
    include?: string[];
    exclude?: string[];
  };
  min_severity?: Severity;
  request_changes_on_error?: boolean;
  create_check_run?: boolean;
  dry_run?: boolean;
  related_files?: boolean;
}

const SEV: Severity[] = ["info", "warning", "error"];

/** Parse `.kiss-review.yml` / `.kiss-review.json` (JSON or minimal YAML). */
export function parseKissReviewConfig(raw: string): KissReviewConfig {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    return normalizeConfig(JSON.parse(trimmed) as Record<string, unknown>);
  }
  return normalizeConfig(parseSimpleYaml(trimmed));
}

function normalizeConfig(obj: Record<string, unknown>): KissReviewConfig {
  const out: KissReviewConfig = {};
  if (typeof obj.provider === "string") out.provider = obj.provider;
  if (typeof obj.model === "string") out.model = obj.model;
  if (typeof obj.min_severity === "string" && SEV.includes(obj.min_severity as Severity)) {
    out.min_severity = obj.min_severity as Severity;
  }
  if (typeof obj.request_changes_on_error === "boolean") {
    out.request_changes_on_error = obj.request_changes_on_error;
  }
  if (typeof obj.create_check_run === "boolean") out.create_check_run = obj.create_check_run;
  if (typeof obj.dry_run === "boolean") out.dry_run = obj.dry_run;
  if (typeof obj.related_files === "boolean") out.related_files = obj.related_files;
  if (obj.paths && typeof obj.paths === "object") {
    const p = obj.paths as Record<string, unknown>;
    out.paths = {
      include: Array.isArray(p.include) ? p.include.map(String) : undefined,
      exclude: Array.isArray(p.exclude) ? p.exclude.map(String) : undefined,
    };
  }
  if (Array.isArray(obj.jury)) {
    out.jury = obj.jury.map((j) => {
      if (typeof j === "string") return parseJuryToken(j);
      if (j && typeof j === "object") {
        const o = j as Record<string, unknown>;
        return {
          provider: typeof o.provider === "string" ? o.provider : undefined,
          model: String(o.model ?? ""),
        };
      }
      return { model: String(j) };
    }).filter((j) => j.model);
  }
  return out;
}

/** `provider/model` or bare `model`. */
export function parseJuryToken(token: string): JuryModelSpec {
  const t = token.trim();
  const slash = t.indexOf("/");
  if (slash > 0) return { provider: t.slice(0, slash), model: t.slice(slash + 1) };
  return { model: t };
}

export function parseJuryList(csv: string): JuryModelSpec[] {
  return csv.split(",").map((s) => s.trim()).filter(Boolean).map(parseJuryToken);
}

/**
 * Minimal YAML for our config shape (maps, lists, scalars).
 * Prefer JSON for complex values; this covers the documented examples.
 */
function parseSimpleYaml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    i += 1;
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const m = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    const rest = m[2].trim();
    if (rest === "" || rest === "|" || rest === ">") {
      const { value, next } = readBlock(lines, i, 2);
      i = next;
      root[key] = value;
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      root[key] = JSON.parse(rest.replace(/'/g, '"'));
    } else if (rest === "true" || rest === "false") {
      root[key] = rest === "true";
    } else {
      root[key] = stripQuotes(rest);
    }
  }
  return root;
}

function readBlock(
  lines: string[],
  start: number,
  indent: number,
): { value: unknown; next: number } {
  // list of scalars or maps
  const items: unknown[] = [];
  let i = start;
  let sawList = false;
  const map: Record<string, unknown> = {};
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) {
      i += 1;
      continue;
    }
    const spaces = line.match(/^ */)?.[0].length ?? 0;
    if (spaces < indent && line.trim()) break;
    const trimmed = line.trim();
    if (trimmed.startsWith("- ")) {
      sawList = true;
      const body = trimmed.slice(2).trim();
      if (body.includes(":")) {
        const [k, ...rest] = body.split(":");
        items.push({ [k.trim()]: stripQuotes(rest.join(":").trim()) });
      } else {
        items.push(stripQuotes(body));
      }
      i += 1;
      // continuation keys for list map item
      while (i < lines.length) {
        const n = lines[i];
        const ns = n.match(/^ */)?.[0].length ?? 0;
        if (ns <= indent || !n.trim() || n.trim().startsWith("- ")) break;
        const mm = n.trim().match(/^([A-Za-z0-9_]+):\s*(.*)$/);
        if (mm && typeof items[items.length - 1] === "object") {
          (items[items.length - 1] as Record<string, unknown>)[mm[1]] = stripQuotes(mm[2]);
        }
        i += 1;
      }
      continue;
    }
    const mm = trimmed.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (mm && spaces >= indent) {
      const nestedIndent = spaces + 2;
      if (!mm[2].trim()) {
        const nested = readBlock(lines, i + 1, nestedIndent);
        map[mm[1]] = nested.value;
        i = nested.next;
      } else if (mm[2].trim().startsWith("[")) {
        map[mm[1]] = JSON.parse(mm[2].trim().replace(/'/g, '"'));
        i += 1;
      } else if (mm[2].trim() === "true" || mm[2].trim() === "false") {
        map[mm[1]] = mm[2].trim() === "true";
        i += 1;
      } else {
        map[mm[1]] = stripQuotes(mm[2]);
        i += 1;
      }
      continue;
    }
    break;
  }
  if (sawList) return { value: items, next: i };
  return { value: map, next: i };
}

function stripQuotes(s: string): string {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

export function severityAtLeast(min: Severity | undefined, s: Severity): boolean {
  if (!min) return true;
  return SEV.indexOf(s) >= SEV.indexOf(min);
}

/** Very small glob: `*` and `**` path segments. */
export function pathMatches(path: string, patterns: string[]): boolean {
  return patterns.some((p) => matchGlob(path, p));
}

function matchGlob(path: string, pattern: string): boolean {
  const esc = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "{{GLOBSTAR}}")
    .replace(/\*/g, "[^/]*")
    .replace(/{{GLOBSTAR}}/g, ".*");
  return new RegExp(`^${esc}$`).test(path);
}

export function filterPathsByConfig<T extends { path: string }>(
  files: T[],
  config: KissReviewConfig,
): T[] {
  let out = files;
  if (config.paths?.include?.length) {
    out = out.filter((f) => pathMatches(f.path, config.paths!.include!));
  }
  if (config.paths?.exclude?.length) {
    out = out.filter((f) => !pathMatches(f.path, config.paths!.exclude!));
  }
  return out;
}
