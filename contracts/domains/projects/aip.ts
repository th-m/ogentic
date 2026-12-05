import { Data, Effect, Either } from "effect";
import type { JsonValue } from "@bufbuild/protobuf";
import type { OntologyDraft, OntologyJob, OntologyOverview } from "./ontology.ts";
import type { ComponentGraphDraft, ComponentGraphJob, ComponentGraphOverview } from "./component-graph.ts";
import type { PublishedPage as PublishedPageResource } from "../../../ontology/projects/ogentic-homepage/generated/types.ts";
import type { EditorDraftState, EditorOperationResult, EditorOperationState, EditorResourceState } from "../../../ontology/projects/ogentic-projects/generated/types.ts";

const statuses = {
  INVALID_ARGUMENT: 400,
  UNAUTHENTICATED: 401,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  ABORTED: 409,
  FAILED_PRECONDITION: 400,
  INTERNAL: 500,
  UNAVAILABLE: 503,
  DEADLINE_EXCEEDED: 504,
} as const;

export type AipCode = keyof typeof statuses;
export type AipErrorStatus = {
  code: number;
  status: AipCode;
  message: string;
  details: Array<{
    "@type": "type.googleapis.com/google.rpc.ErrorInfo";
    reason: string;
    domain: "ogentic.com";
  }>;
};

export type AipReply<Data> = { ok: true; data: Data } | { ok: false; error: AipErrorStatus };

export class AipError extends Data.TaggedError("AipError")<{
  code: AipCode;
  reason: string;
  message: string;
}> {
  get status() {
    return statuses[this.code];
  }
}

export function errorStatus(error: AipError): AipErrorStatus {
  return {
    code: error.status,
    status: error.code,
    message: error.message,
    details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: error.reason, domain: "ogentic.com" }],
  };
}

export async function runAipEffect<A>(work: Effect.Effect<A, AipError>, signal?: AbortSignal): Promise<A> {
  const result = await Effect.runPromise(Effect.either(work), { signal });
  if (Either.isLeft(result)) throw result.left;
  return result.right;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isJsonValue(value: unknown): value is JsonValue {
  const pending = [{ value, depth: 0 }];
  while (pending.length) {
    const entry = pending.pop();
    if (!entry) break;
    const { value, depth } = entry;
    if (depth > 80) return false;
    if (value === null || typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))) continue;
    if (!Array.isArray(value) && !isRecord(value)) return false;
    for (const child of Object.values(value)) pending.push({ value: child, depth: depth + 1 });
  }
  return true;
}

export function readAipError(value: unknown, status: number): AipError {
  if (isRecord(value) && isRecord(value.error)) {
    const { code, status: name, message, details } = value.error;
    if (typeof name === "string" && Object.hasOwn(statuses, name) && code === status &&
      statuses[name as AipCode] === status && typeof message === "string" && Array.isArray(details)) {
      const info = details.find((detail) => isRecord(detail) &&
        detail["@type"] === "type.googleapis.com/google.rpc.ErrorInfo" && typeof detail.reason === "string");
      if (info && typeof info.reason === "string") return new AipError({ code: name as AipCode, reason: info.reason, message });
    }
  }
  return new AipError({ code: "UNAVAILABLE", reason: "INVALID_API_ERROR", message: "The request could not be completed." });
}

export const operationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ProjectResourceKind = "ontology" | "componentGraph";

function aipOperation<Id extends string, Method extends "GET" | "PATCH" | "POST", Path extends `/v1/${string}`, Schema extends string>(
  id: Id, method: Method, pattern: Path, schema: Schema,
) {
  return {
    id, method, pattern, profile: "aip-rest-v1",
    success: { status: 200, mediaType: "application/json", schema },
    failure: { mediaType: "application/json", schema: "AipErrorEnvelope" },
    responseHeaders: ["Cache-Control"],
  } as const;
}

export const aipOperations = {
  getHomePage: aipOperation("get-home-page", "GET", "/v1/pages/{page}", "PublishedPage"),
  listProjects: aipOperation("list-projects", "GET", "/v1/projects", "ListProjectsResponse"),
  getOntology: aipOperation("get-ontology", "GET", "/v1/projects/{project}/ontology", "OntologyResource"),
  getOntologyDraft: aipOperation("get-ontology-draft", "GET", "/v1/projects/{project}/ontology/draft", "OntologyDraftResource"),
  listOntologyRevisions: aipOperation("list-ontology-revisions", "GET", "/v1/projects/{project}/ontology/revisions", "ListOntologyRevisionsResponse"),
  updateOntologyDraft: aipOperation("update-ontology-draft", "PATCH", "/v1/projects/{project}/ontology/draft", "OntologyDraftResource"),
  verifyOntology: aipOperation("verify-ontology", "POST", "/v1/projects/{project}/ontology:verify", "ProjectOperation"),
  openOntologyPullRequest: aipOperation("open-ontology-pull-request", "POST", "/v1/projects/{project}/ontology:openPullRequest", "ProjectOperation"),
  getComponentGraph: aipOperation("get-component-graph", "GET", "/v1/projects/{project}/componentGraph", "ComponentGraphResource"),
  getComponentGraphDraft: aipOperation("get-component-graph-draft", "GET", "/v1/projects/{project}/componentGraph/draft", "ComponentGraphDraftResource"),
  listComponentGraphRevisions: aipOperation("list-component-graph-revisions", "GET", "/v1/projects/{project}/componentGraph/revisions", "ListComponentGraphRevisionsResponse"),
  updateComponentGraphDraft: aipOperation("update-component-graph-draft", "PATCH", "/v1/projects/{project}/componentGraph/draft", "ComponentGraphDraftResource"),
  verifyComponentGraph: aipOperation("verify-component-graph", "POST", "/v1/projects/{project}/componentGraph:verify", "ProjectOperation"),
  openComponentGraphPullRequest: aipOperation("open-component-graph-pull-request", "POST", "/v1/projects/{project}/componentGraph:openPullRequest", "ProjectOperation"),
  getProjectOperation: aipOperation("get-project-operation", "GET", "/v1/projects/{project}/operations/{operation}", "ProjectOperation"),
} as const;

export function projectResourceName(slug: string, kind: ProjectResourceKind) {
  return `projects/${slug}/${kind}`;
}

export function projectResourcePath(slug: string, kind: ProjectResourceKind) {
  return `/v1/${projectResourceName(encodeURIComponent(slug), kind)}`;
}

export function draftEtag(version: number) {
  return `"${version}"`;
}

export function readDraftEtag(value: unknown): number | undefined {
  const match = typeof value === "string" ? /^"(0|[1-9][0-9]*)"$/.exec(value) : null;
  if (!match) return undefined;
  const version = Number(match[1]);
  if (Number.isInteger(version) && version <= 2147483647) return version;
}

export type PublishedPage = Omit<PublishedPageResource, "name" | "testimonials"> & {
  name: "pages/home";
  testimonials: PublishedPageResource["testimonials"][number]["testimonial"][];
};

export type NamedDraft<Draft extends { version: number }> = Draft & Pick<EditorDraftState, "name" | "etag">;
export type OntologyResource = OntologyOverview & Pick<EditorResourceState, "name"> & { draft: NamedDraft<OntologyDraft> };
export type ComponentGraphResource = ComponentGraphOverview & Pick<EditorResourceState, "name"> & { draft: NamedDraft<ComponentGraphDraft> };

export type ProjectOperationMetadata<Job extends OntologyJob | ComponentGraphJob> = {
  "@type": "type.googleapis.com/ogentic.api.v1.ProjectOperationMetadata";
  resource: string;
  job: Job;
};

export type ProjectOperation<Job extends OntologyJob | ComponentGraphJob> = Pick<EditorOperationState, "name"> & {
  metadata: ProjectOperationMetadata<Job>;
} & (
  | { done: false }
  | { done: true; error: Omit<AipErrorStatus, "status"> }
  | { done: true; response: EditorOperationResult & {
    "@type": "type.googleapis.com/ogentic.api.v1.ProjectOperationResult";
  } }
);
