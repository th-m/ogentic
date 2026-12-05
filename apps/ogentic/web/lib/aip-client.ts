import { Effect } from "effect";
import {
  AipError, draftEtag, isRecord, operationIdPattern, projectResourceName, projectResourcePath, readAipError,
  type AipReply, type ProjectResourceKind,
} from "@contracts/domains/projects/aip";
import type { EnqueueOntologyJob } from "@contracts/domains/projects/ontology";
import {
  decodeEditorOpenPullRequestRequest, decodeEditorOperationResult, decodeEditorOperationState, decodeEditorVerifyRequest,
  editorDraftState, editorResourceState,
} from "@contracts/domains/projects/editor-operations";

function invalidReply() {
  return new AipError({ code: "INTERNAL", reason: "INVALID_API_RESPONSE", message: "The server returned an invalid response." });
}

function networkError(cause: unknown) {
  return cause instanceof AipError ? cause : new AipError({
    code: "UNAVAILABLE", reason: "API_UNAVAILABLE", message: "The server is temporarily unavailable.",
  });
}

export function readServerReply<Data>(load: (signal: AbortSignal) => Promise<AipReply<Data>>) {
  return Effect.tryPromise({
    try: async (signal) => {
      const result = await load(signal);
      if (!result.ok) throw readAipError({ error: result.error }, result.error.code);
      return result.data;
    },
    catch: networkError,
  });
}

export function requestResource<Data>(path: string, decode: (value: unknown) => Data, options?: { method: "PATCH" | "POST"; body: object }) {
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(path, {
        signal,
        ...(options && { method: options.method, body: JSON.stringify(options.body), headers: { "Content-Type": "application/json" } }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw readAipError(payload, response.status);
      try {
        return decode(payload);
      } catch {
        throw invalidReply();
      }
    },
    catch: networkError,
  });
}

export function operationRequest(slug: string, kind: ProjectResourceKind, job: EnqueueOntologyJob) {
  const name = projectResourceName(slug, kind);
  const etag = draftEtag(job.expectedVersion);
  return {
    path: `${projectResourcePath(slug, kind)}:${job.kind === "verify" ? "verify" : "openPullRequest"}`,
    body: job.kind === "verify" ? decodeEditorVerifyRequest({ name, etag })
      : decodeEditorOpenPullRequestRequest({ name, etag, revision: `${name}/revisions/${job.revisionId}` }),
  };
}

export function decodeOperationJob<Job>(value: unknown, resource: string, isJob: (job: unknown) => job is Job): Job {
  if (!isRecord(value) || !isRecord(value.metadata) || value.metadata.resource !== resource ||
    !isJob(value.metadata.job)) throw invalidReply();
  const state = decodeEditorOperationState({ name: value.name, done: value.done });
  if (state.done && isRecord(value.response)) {
    const { "@type": type, ...result } = value.response;
    if (type !== "type.googleapis.com/ogentic.api.v1.ProjectOperationResult") throw invalidReply();
    decodeEditorOperationResult(result);
  }
  return value.metadata.job;
}

export function hasJobMetadata(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.id === "string" && operationIdPattern.test(value.id) &&
    (value.kind === "verify" || value.kind === "open_pr") &&
    typeof value.status === "string" && ["queued", "running", "succeeded", "failed", "stale"].includes(value.status) &&
    Number.isInteger(value.draft_version) && typeof value.created_at === "string" && typeof value.updated_at === "string" &&
    (value.report === null || (isRecord(value.report) && Array.isArray(value.report.diagnostics)));
}

export function hasProjectOverview(value: unknown, resource: string): value is Record<string, unknown> {
  if (!(isRecord(value) && value.name === resource && isRecord(value.project) && isRecord(value.draft) &&
    typeof value.project.id === "string" && typeof value.project.slug === "string" && typeof value.project.name === "string" &&
    typeof value.project.repository === "string" && typeof value.project.base_branch === "string" &&
    typeof value.role === "string" && ["viewer", "editor", "maintainer"].includes(value.role) &&
    Array.isArray(value.jobs) && value.jobs.every(hasJobMetadata) && Array.isArray(value.revisions) && Array.isArray(value.releases))) return false;
  const { name, etag, version, updated_at } = value.draft;
  editorResourceState(value.name, value.project.id, value.role, editorDraftState({ name, etag, version, updated_at }));
  return true;
}
