import { isRecord } from "@contracts/domains/projects/aip";

export const applicationRunIntentLimit = 4000;

export type ApplicationRun = {
  id: string;
  project: string;
  repository: string;
  intent: string;
  status: string;
  base: string;
  graphDigest: string;
  branch: string;
  commit?: string;
  pr?: string;
  preview?: string;
  artifact?: string;
  paths?: string[];
  updatedAt: string;
  checks: { name: string; passed: boolean }[];
};

function webUrl(value: unknown) {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && (url.protocol === "https:" ||
      (url.protocol === "http:" && isLoopbackHostname(url.hostname)))) return url;
  } catch {
    return undefined;
  }
}

export function isLoopbackHostname(hostname: string) {
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function decodeApplicationRun(value: unknown, project: string, repository: string): ApplicationRun {
  if (!isRecord(value) || value.project !== project || value.repository !== repository) throw new TypeError("Invalid application run project");
  const { id, intent, status, base, graphDigest, branch, commit, updatedAt, checks } = value;
  if (typeof id !== "string" || typeof intent !== "string" || typeof status !== "string" ||
    typeof base !== "string" || typeof graphDigest !== "string" || typeof branch !== "string" ||
    (commit !== undefined && typeof commit !== "string") || typeof updatedAt !== "string" || !Array.isArray(checks)) {
    throw new TypeError("Invalid application run fields");
  }
  const pr = webUrl(value.pr);
  const preview = webUrl(value.preview);
  return {
    id, project, repository, intent, status, base, graphDigest, branch, updatedAt,
    ...(commit && { commit }),
    ...(typeof value.artifact === "string" && /^[a-f0-9]{64}$/.test(value.artifact) && { artifact: value.artifact }),
    ...(Array.isArray(value.paths) && value.paths.every((path) => typeof path === "string") && { paths: value.paths }),
    ...(pr?.origin === "https://github.com" && pr.pathname.startsWith(`/${repository}/pull/`) &&
      /^\d+$/.test(pr.pathname.slice(`/${repository}/pull/`.length)) && { pr: `${pr.origin}${pr.pathname}` }),
    ...(preview && { preview: `${preview.origin}${preview.pathname}` }),
    checks: checks.map((check) => {
      if (!isRecord(check) || typeof check.name !== "string" || typeof check.passed !== "boolean") {
        throw new TypeError("Invalid application run check");
      }
      return { name: check.name, passed: check.passed };
    }),
  };
}

export function decodeApplicationRuns(value: unknown, project: string, repository: string): ApplicationRun[] {
  if (!Array.isArray(value)) throw new TypeError("Invalid application run list");
  return value.map((run) => decodeApplicationRun(run, project, repository));
}
