import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { Effect } from "effect";
import type { JsonValue } from "@bufbuild/protobuf";
import { AipError, isJsonValue, isRecord, operationIdPattern, runAipEffect, type ProjectResourceKind } from "@contracts/domains/projects/aip";
import { decodeEditorOperationReadRequest, decodeEditorReadRequest } from "@contracts/domains/projects/editor-operations";
import { isOntologyFiles, ontologyProjectSlug, type EnqueueOntologyJob, type OntologyDraft, type OntologyFiles,
  type OntologyDiagnostic, type OntologyJob, type OntologyOverview, type OntologyProjectMembership, type OntologyRole } from "@contracts/domains/projects/ontology";
import type { ComponentGraphDraft, ComponentGraphJob, ComponentGraphOverview } from "@contracts/domains/projects/component-graph";
import { decodeOntologyDraft, decodeProject, decodeVerifiedOntologyRevision } from "../../../../../ontology/projects/ogentic-projects/generated/types.ts";
import { privateProjectHeaders } from "../project-navigation";
import { publishedEditorApiConfiguration } from "../platform/published-adapters.server";
import { ontologyServerClient } from "./project-auth.server";

const ontologyErrors = {
  401: "Sign in to access this project.",
  403: "Your project role cannot make this change.",
  404: "Project not found.",
  409: "The draft or its verification changed. Reload the draft and retry.",
  422: "The request contains unsupported files or invalid data.",
  428: "Supply the current draft version before saving.",
  502: "Projects are temporarily unavailable.",
  503: "Projects are not configured.",
} as const;

type OntologyErrorStatus = keyof typeof ontologyErrors;
type OntologyError = { status: OntologyErrorStatus; error: string };
export type OntologyResult<Data> = { status: 200; data: Data } | OntologyError;
type Client = NonNullable<ReturnType<typeof ontologyServerClient>>;
type RpcResult<Data> = { data: Data | null; error: { code: string } | null };

function providerProblem(code: string) {
  switch (code) {
    case "PT401": return new AipError({ code: "UNAUTHENTICATED", reason: "SIGN_IN_REQUIRED", message: ontologyErrors[401] });
    case "42501":
    case "PT403": return new AipError({ code: "PERMISSION_DENIED", reason: "PROJECT_ROLE_REQUIRED", message: ontologyErrors[403] });
    case "PT404": return new AipError({ code: "NOT_FOUND", reason: "PROJECT_RESOURCE_NOT_FOUND", message: "Project resource not found." });
    case "PT409": return new AipError({ code: "ABORTED", reason: "STALE_DRAFT", message: ontologyErrors[409] });
    case "PT422": return new AipError({ code: "INVALID_ARGUMENT", reason: "INVALID_PROJECT_INPUT", message: ontologyErrors[422] });
    default: return new AipError({ code: "UNAVAILABLE", reason: "PROJECT_PROVIDER_UNAVAILABLE", message: ontologyErrors[502] });
  }
}

function decodeRpc<Data>(result: RpcResult<Data>, validate: (data: Data) => Data): Data {
  if (result.error) throw providerProblem(result.error.code);
  try {
    if (result.data === null) throw new Error("Missing RPC response");
    return validate(result.data);
  } catch {
    throw new AipError({ code: "INTERNAL", reason: "INVALID_PROJECT_RESPONSE", message: ontologyErrors[502] });
  }
}

function validateRole(role: OntologyRole): OntologyRole {
  if (role !== "viewer" && role !== "editor" && role !== "maintainer") throw new TypeError("Invalid project role");
  return role;
}

function validateOntologyDraft({ files, updated_at, ...fields }: OntologyDraft): OntologyDraft {
  if (!isOntologyFiles(files)) throw new TypeError("Invalid ontology source files");
  const draft = decodeOntologyDraft(updated_at === null ? fields : { ...fields, updated_at });
  return { ...draft, files, updated_at: draft.updated_at ?? null };
}

function validateComponentDraft({ graph, updated_at, ...fields }: ComponentGraphDraft): ComponentGraphDraft {
  if (graph !== null && (!isRecord(graph) || !isJsonValue(graph))) throw new TypeError("Invalid component graph");
  const draft = decodeOntologyDraft(updated_at === null ? fields : { ...fields, updated_at });
  return { ...draft, graph, updated_at: draft.updated_at ?? null };
}

function validateReport<Report extends { verified: boolean; diagnostics: OntologyDiagnostic[] }>(report: Report): Report {
  if (typeof report.verified !== "boolean" || !Array.isArray(report.diagnostics)) throw new TypeError("Invalid verification report");
  return { ...report, diagnostics: report.diagnostics.map((item) => {
    if (typeof item.severity !== "string" || typeof item.code !== "string" || typeof item.message !== "string" ||
      (item.path != null && typeof item.path !== "string") || (item.line != null && !Number.isInteger(item.line))) {
      throw new TypeError("Invalid verification diagnostic");
    }
    return { ...item, path: item.path ?? null, line: item.line ?? null };
  }) };
}

function validateJob<Job extends OntologyJob | ComponentGraphJob>(job: Job): Job {
  if (!operationIdPattern.test(job.id) || !["verify", "open_pr"].includes(job.kind) ||
    !["queued", "running", "succeeded", "failed", "stale"].includes(job.status) ||
    !Number.isInteger(job.draft_version)) {
    throw new TypeError("Invalid project operation");
  }
  return job.report === null ? job : { ...job, report: validateReport(job.report) };
}

function validateOntologyOverview({ project, role, draft, jobs, revisions, releases }: OntologyOverview): OntologyOverview {
  return {
    project: decodeProject(project),
    role: validateRole(role),
    draft: validateOntologyDraft(draft),
    jobs: jobs.map(validateJob),
    revisions: revisions.map(({ report, ...revision }) => ({ ...decodeVerifiedOntologyRevision(revision), report: validateReport(report) })),
    releases,
  };
}

function validateComponentOverview({ project, role, draft, jobs, revisions, releases, deployments = [], component_revisions }: ComponentGraphOverview): ComponentGraphOverview {
  return {
    project: decodeProject(project),
    role: validateRole(role),
    draft: validateComponentDraft(draft),
    jobs: jobs.map(validateJob),
    revisions: revisions.map(({ report, graph, ...revision }) => {
      if (!isRecord(graph) || !isJsonValue(graph)) throw new TypeError("Invalid verified graph");
      return { ...decodeVerifiedOntologyRevision(revision), report: validateReport(report), graph };
    }),
    component_revisions,
    deployments: deployments.map(({ environment, revision_id, commit_sha, action, activated_at }) => {
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(environment) || !operationIdPattern.test(revision_id) ||
          !/^[a-f0-9]{40}$/.test(commit_sha) || (action !== "record" && action !== "rollback") ||
          typeof activated_at !== "string") throw new TypeError("Invalid component graph deployment");
      return { environment, revision_id, commit_sha, action, activated_at };
    }),
    releases,
  };
}

function validateProjects(projects: OntologyProjectMembership[]): OntologyProjectMembership[] {
  return projects.map(({ role, ...project }) => ({ ...decodeProject(project), role: validateRole(role) }));
}

function requireEditorApi(kind: ProjectResourceKind) {
  try {
    publishedEditorApiConfiguration(kind);
  } catch {
    throw new AipError({ code: "UNAVAILABLE", reason: "EDITOR_API_NOT_CONFIGURED", message: ontologyErrors[503] });
  }
}

function projectEffect<Data>(projectSlug: string | undefined, run: (client: Client, signal: AbortSignal, actor: string) => Promise<Data>, kind?: ProjectResourceKind) {
  return Effect.tryPromise({
    try: async (signal) => {
      setResponseHeader("cache-control", privateProjectHeaders["cache-control"]);
      if (projectSlug !== undefined) {
        if (!ontologyProjectSlug.test(projectSlug)) throw providerProblem("PT404");
        decodeEditorReadRequest({ projectSlug });
      }
      const supabase = ontologyServerClient(signal);
      if (!supabase) throw new AipError({ code: "UNAVAILABLE", reason: "PROJECTS_NOT_CONFIGURED", message: ontologyErrors[503] });
      const { data, error } = await supabase.auth.getClaims();
      if (error?.status === 0 || (error?.status ?? 0) >= 500) throw providerProblem("UNKNOWN");
      if (!data?.claims.sub) throw providerProblem("PT401");
      if (kind) requireEditorApi(kind);
      return run(supabase, signal, data.claims.sub);
    },
    catch: (cause) => cause instanceof AipError ? cause : providerProblem("UNKNOWN"),
  }).pipe(Effect.timeoutFail({
    duration: "8 seconds",
    onTimeout: () => new AipError({ code: "DEADLINE_EXCEEDED", reason: "PROJECT_TIMEOUT", message: "The project request timed out." }),
  }));
}

export function readOntology(projectSlug: string) {
  return projectEffect(projectSlug, async (client, signal) => decodeRpc(
    await client.rpc("ontology_project", { p_slug: projectSlug }).abortSignal(signal), validateOntologyOverview,
  ), "ontology");
}

export function writeOntologyDraft(projectSlug: string, expectedVersion: number, files: OntologyFiles) {
  return projectEffect(projectSlug, async (client, signal) => decodeRpc(
    await client.rpc("ontology_save_draft", {
      p_slug: projectSlug, p_expected_version: expectedVersion, p_files: files,
    }).abortSignal(signal), validateOntologyDraft,
  ), "ontology");
}

export function startOntologyJob(projectSlug: string, job: EnqueueOntologyJob) {
  return projectEffect(projectSlug, async (client, signal) => decodeRpc(
    await client.rpc("ontology_enqueue", {
      p_slug: projectSlug, p_expected_version: job.expectedVersion, p_kind: job.kind, p_revision_id: job.revisionId ?? null,
    }).abortSignal(signal), validateJob,
  ), "ontology");
}

export function readComponentGraph(projectSlug: string) {
  return projectEffect(projectSlug, async (client, signal) => decodeRpc(
    await client.rpc("component_graph_project", { p_slug: projectSlug }).abortSignal(signal), validateComponentOverview,
  ), "componentGraph");
}

export function writeComponentDraft(projectSlug: string, expectedVersion: number, graph: JsonValue) {
  return projectEffect(projectSlug, async (client, signal) => decodeRpc(
    await client.rpc("component_graph_save_draft", {
      p_slug: projectSlug, p_expected_version: expectedVersion, p_graph: graph,
    }).abortSignal(signal), validateComponentDraft,
  ), "componentGraph");
}

export function startComponentGraphJob(projectSlug: string, job: EnqueueOntologyJob) {
  return projectEffect(projectSlug, async (client, signal) => decodeRpc(
    await client.rpc("component_graph_enqueue", {
      p_slug: projectSlug, p_expected_version: job.expectedVersion, p_kind: job.kind, p_revision_id: job.revisionId ?? null,
    }).abortSignal(signal), validateJob,
  ), "componentGraph");
}

export function readProjectJob(projectSlug: string, id: string) {
  if (!operationIdPattern.test(id)) return Effect.fail(providerProblem("PT404"));
  return projectEffect(projectSlug, async (client, signal) => {
    const request = decodeEditorOperationReadRequest({ projectSlug, operationId: id });
    const params = { p_slug: request.projectSlug, p_id: request.operationId };
    requireEditorApi("ontology");
    const ontology = await client.rpc("ontology_get_job", params).abortSignal(signal);
    if (ontology.error?.code !== "PT404") {
      return { resource: "ontology" as const, job: decodeRpc(ontology, validateJob) };
    }
    requireEditorApi("componentGraph");
    const graph = await client.rpc("component_graph_get_job", params).abortSignal(signal);
    return { resource: "componentGraph" as const, job: decodeRpc(graph, validateJob) };
  });
}

async function projectMemberships(client: Client, signal: AbortSignal) {
  return decodeRpc(
    await client.rpc("ontology_projects").abortSignal(signal), validateProjects,
  );
}

export function readProjectMemberships() {
  return projectEffect(undefined, projectMemberships);
}

export function requireProjectEditor(projectSlug: string) {
  return projectEffect(projectSlug, async (client, signal, actor) => {
    const project = (await projectMemberships(client, signal)).find(({ slug }) => slug === projectSlug);
    if (!project) throw providerProblem("PT404");
    if (project.role !== "editor" && project.role !== "maintainer") throw providerProblem("PT403");
    return { actor, repository: project.repository };
  });
}

async function legacyRead<Data>(work: Effect.Effect<Data, AipError>): Promise<OntologyResult<Data>> {
  const signal = getRequest().signal;
  try {
    return { status: 200, data: await runAipEffect(work, signal) };
  } catch (error) {
    if (signal.aborted) throw error;
    const status = error instanceof AipError && error.status in ontologyErrors ? error.status as OntologyErrorStatus : 502;
    return { status, error: ontologyErrors[status] };
  }
}

export function readProjectMembershipsData() {
  return legacyRead(readProjectMemberships());
}
