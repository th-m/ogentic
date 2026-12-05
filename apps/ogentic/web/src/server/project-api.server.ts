import { Effect } from "effect";
import {
  AipError, draftEtag, errorStatus, isJsonValue, isRecord, operationIdPattern, projectResourceName, readDraftEtag,
  type ProjectOperation, type ProjectOperationMetadata, type ProjectResourceKind,
} from "@contracts/domains/projects/aip";
import { isOntologyFiles, type EnqueueOntologyJob, type OntologyJob } from "@contracts/domains/projects/ontology";
import type { ComponentGraphJob } from "@contracts/domains/projects/component-graph";
import { invalidArgument, paginate, readAipJson, respondAip } from "./aip.server";
import {
  readComponentGraph, readOntology, readProjectJob, readProjectMemberships, startComponentGraphJob, startOntologyJob,
  writeComponentDraft, writeOntologyDraft,
} from "./project-ontology.server";

function projectNotFound() {
  return new AipError({ code: "NOT_FOUND", reason: "PROJECT_RESOURCE_NOT_FOUND", message: "Project resource not found." });
}

function namedDraft<Draft extends { version: number }>(name: string, draft: Draft) {
  return { ...draft, name: `${name}/draft`, etag: draftEtag(draft.version) };
}

function readProjectResource(request: Request, slug: string, kind: ProjectResourceKind) {
  const name = projectResourceName(slug, kind);
  return kind === "ontology"
    ? respondAip(request, readOntology(slug).pipe(Effect.map((data) => ({ ...data, name, draft: namedDraft(name, data.draft) }))))
    : respondAip(request, readComponentGraph(slug).pipe(Effect.map((data) => ({ ...data, name, draft: namedDraft(name, data.draft) }))));
}

function readProjectDraft(request: Request, slug: string, kind: ProjectResourceKind) {
  const name = projectResourceName(slug, kind);
  return kind === "ontology"
    ? respondAip(request, readOntology(slug).pipe(Effect.map(({ draft }) => namedDraft(name, draft))))
    : respondAip(request, readComponentGraph(slug).pipe(Effect.map(({ draft }) => namedDraft(name, draft))));
}

function listProjectRevisions(request: Request, slug: string, kind: ProjectResourceKind) {
  const name = projectResourceName(slug, kind);
  return respondAip(request, Effect.gen(function* () {
    const data = yield* (kind === "ontology" ? readOntology(slug) : readComponentGraph(slug));
    const revisions = data.revisions.map((revision) => ({ ...revision, name: `${name}/revisions/${revision.id}` }));
    const page = yield* paginate(request, `${name}/revisions`, revisions);
    return { revisions: page.items, nextPageToken: page.nextPageToken };
  }));
}

export function listProjects(request: Request) {
  return respondAip(request, Effect.gen(function* () {
    const projects = yield* readProjectMemberships();
    const page = yield* paginate(request, "projects", projects);
    return {
      projects: page.items.map(({ name: displayName, base_branch: baseBranch, ...project }) => ({
        ...project, name: `projects/${project.slug}`, displayName, baseBranch,
      })),
      nextPageToken: page.nextPageToken,
    };
  }));
}

function updateProjectDraft(request: Request, slug: string, kind: ProjectResourceKind) {
  const name = projectResourceName(slug, kind);
  const field = kind === "ontology" ? "files" : "graph";
  const masks = new URL(request.url).searchParams.getAll("updateMask");
  const work = Effect.gen(function* () {
    if (masks.length !== 1 || masks[0] !== field) {
      return yield* invalidArgument("INVALID_UPDATE_MASK", `Supply updateMask=${field}.`);
    }
    const body = yield* readAipJson(request);
    if (body.name !== `${name}/draft`) return yield* invalidArgument("RESOURCE_NAME_MISMATCH", "The draft name must match the request path.");
    const version = readDraftEtag(body.etag);
    if (version === undefined) return yield* invalidArgument("DRAFT_ETAG_REQUIRED", "Supply the current draft etag.");

    if (kind === "ontology") {
      if (!isOntologyFiles(body.files)) return yield* invalidArgument("INVALID_ONTOLOGY_FILES", "Supply supported ontology source files.");
      return namedDraft(name, yield* writeOntologyDraft(slug, version, body.files));
    }

    if (!isRecord(body.graph) || !isJsonValue(body.graph)) return yield* invalidArgument("INVALID_GRAPH", "Supply a component graph object.");
    return namedDraft(name, yield* writeComponentDraft(slug, version, body.graph));
  });
  return respondAip(request, work);
}

function makeOperation<Job extends OntologyJob | ComponentGraphJob>(slug: string, kind: ProjectResourceKind, job: Job): ProjectOperation<Job> {
  const name = `projects/${slug}/operations/${job.id}`;
  const metadata: ProjectOperationMetadata<Job> = {
    "@type": "type.googleapis.com/ogentic.api.v1.ProjectOperationMetadata", resource: projectResourceName(slug, kind), job,
  };
  if (job.status === "queued" || job.status === "running") return { name, metadata, done: false };
  if (job.status === "stale" || (job.status === "failed" && !(job.kind === "verify" && job.report))) {
    const stale = job.status === "stale";
    const problem = errorStatus(new AipError({
      code: stale ? "ABORTED" : "INTERNAL", reason: stale ? "STALE_DRAFT" : "PROJECT_OPERATION_FAILED",
      message: stale ? "The draft changed before this operation completed." : "The project operation failed.",
    }));
    return { name, metadata, done: true, error: { code: stale ? 10 : 13, message: problem.message, details: problem.details } };
  }
  return { name, metadata, done: true, response: {
    "@type": "type.googleapis.com/ogentic.api.v1.ProjectOperationResult",
    ...(job.kind === "verify" && { verificationPassed: job.report?.verified ?? false }),
    ...(job.revision_id && { revisionId: job.revision_id }),
    ...(job.pr_url && { pullRequestUrl: job.pr_url }),
  } };
}

function startProjectOperation(request: Request, slug: string, resource: ProjectResourceKind, kind: EnqueueOntologyJob["kind"]) {
  const work = Effect.gen(function* () {
    const body = yield* readAipJson(request);
    const name = projectResourceName(slug, resource);
    const expectedVersion = readDraftEtag(body.etag);
    if (body.name !== undefined && body.name !== name) return yield* invalidArgument("RESOURCE_NAME_MISMATCH", "The resource name must match the request path.");
    if (expectedVersion === undefined) return yield* invalidArgument("DRAFT_ETAG_REQUIRED", "Supply the current draft etag.");
    let job: EnqueueOntologyJob;
    if (kind === "verify") {
      job = { expectedVersion, kind };
    } else {
      const prefix = `${name}/revisions/`;
      const revisionId = typeof body.revision === "string" && body.revision.startsWith(prefix) ? body.revision.slice(prefix.length) : "";
      if (!operationIdPattern.test(revisionId)) return yield* invalidArgument("VERIFIED_REVISION_REQUIRED", "Supply a verified revision from this project.");
      job = { expectedVersion, kind, revisionId };
    }
    const result = yield* (resource === "ontology" ? startOntologyJob(slug, job) : startComponentGraphJob(slug, job));
    return makeOperation(slug, resource, result);
  });
  return respondAip(request, work);
}

export function projectApi(request: Request, projectSlug: string, path: string | undefined) {
  if (request.method === "GET") {
    if (path === "ontology" || path === "componentGraph") return readProjectResource(request, projectSlug, path);
    if (path === "ontology/draft") return readProjectDraft(request, projectSlug, "ontology");
    if (path === "componentGraph/draft") return readProjectDraft(request, projectSlug, "componentGraph");
    if (path === "ontology/revisions") return listProjectRevisions(request, projectSlug, "ontology");
    if (path === "componentGraph/revisions") return listProjectRevisions(request, projectSlug, "componentGraph");
    if (path?.startsWith("operations/")) {
      return respondAip(request, readProjectJob(projectSlug, path.slice("operations/".length)).pipe(
        Effect.map(({ resource, job }) => makeOperation(projectSlug, resource, job)),
      ));
    }
  }
  if (request.method === "PATCH") {
    if (path === "ontology/draft") return updateProjectDraft(request, projectSlug, "ontology");
    if (path === "componentGraph/draft") return updateProjectDraft(request, projectSlug, "componentGraph");
  }
  if (request.method === "POST") {
    if (path === "ontology:verify") return startProjectOperation(request, projectSlug, "ontology", "verify");
    if (path === "ontology:openPullRequest") return startProjectOperation(request, projectSlug, "ontology", "open_pr");
    if (path === "componentGraph:verify") return startProjectOperation(request, projectSlug, "componentGraph", "verify");
    if (path === "componentGraph:openPullRequest") return startProjectOperation(request, projectSlug, "componentGraph", "open_pr");
  }
  return respondAip(request, Effect.fail(projectNotFound()));
}
