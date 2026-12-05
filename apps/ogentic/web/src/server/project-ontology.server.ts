import { setResponseHeader } from "@tanstack/react-start/server";
import {
  isOntologyFiles,
  ontologyProjectSlug,
  type OntologyDraft,
  type OntologyOverview,
  type OntologyProjectMembership,
  type OntologyRole,
} from "@contracts/domains/projects/ontology";
import {
  decodeOntologyDraft,
  decodeProject,
  decodeVerifiedOntologyRevision,
} from "../../../../../ontology/projects/ogentic-projects/generated/types.ts";
import { privateProjectHeaders } from "../project-navigation";
import { ontologyServerClient } from "./project-auth.server";

const ontologyErrors = {
  401: "Sign in to access this project.",
  403: "Your project role cannot make this change.",
  404: "Project not found.",
  409: "The draft or its verification changed. Reload the draft and retry.",
  422: "The request contains unsupported ontology files or invalid data.",
  428: "Supply the current draft version before saving.",
  502: "Projects are temporarily unavailable.",
  503: "Projects are not configured.",
} as const;

type OntologyErrorStatus = keyof typeof ontologyErrors;
type OntologyError = { status: OntologyErrorStatus; error: string };

export type OntologyResult<Data> = { status: 200; data: Data } | OntologyError;

export function ontologyFailure(status: OntologyErrorStatus): OntologyError {
  return { status, error: ontologyErrors[status] };
}

function ontologyErrorStatus(code: string): OntologyErrorStatus {
  switch (code) {
    case "PT401": return 401;
    case "42501":
    case "PT403": return 403;
    case "PT404": return 404;
    case "PT409": return 409;
    case "PT422": return 422;
    default: return 502;
  }
}

export function ontologyRpcResult<Data>(
  result: { data: Data | null; error: { code: string } | null },
  validate?: (data: Data) => Data,
): OntologyResult<Data> {
  if (result.error) return ontologyFailure(ontologyErrorStatus(result.error.code));
  if (result.data === null) return ontologyFailure(502);

  try {
    return { status: 200, data: validate ? validate(result.data) : result.data };
  } catch {
    return ontologyFailure(502);
  }
}

function validateRole(role: OntologyRole): OntologyRole {
  if (role !== "viewer" && role !== "editor" && role !== "maintainer") throw new TypeError("Invalid project role");
  return role;
}

export function validateOntologyDraft({ files, updated_at, ...fields }: OntologyDraft): OntologyDraft {
  if (!isOntologyFiles(files)) throw new TypeError("Invalid ontology source files");
  const draft = decodeOntologyDraft(updated_at === null ? fields : { ...fields, updated_at });
  return { ...draft, files, updated_at: draft.updated_at ?? null };
}

function validateOntologyOverview({ project, role, draft, revisions, ...fields }: OntologyOverview): OntologyOverview {
  return {
    ...fields,
    project: decodeProject(project),
    role: validateRole(role),
    draft: validateOntologyDraft(draft),
    revisions: revisions.map(({ report, ...revision }) => ({ ...decodeVerifiedOntologyRevision(revision), report })),
  };
}

function validateOntologyProjects(projects: OntologyProjectMembership[]): OntologyProjectMembership[] {
  return projects.map(({ role, ...project }) => ({ ...decodeProject(project), role: validateRole(role) }));
}

async function requireOntologySession() {
  const supabase = ontologyServerClient();
  if (!supabase) return ontologyFailure(503);
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims.sub) return ontologyFailure(401);
  return { supabase };
}

export async function requireProjectSession(projectSlug: string) {
  if (!ontologyProjectSlug.test(projectSlug)) {
    setResponseHeader("cache-control", privateProjectHeaders["cache-control"]);
    return ontologyFailure(404);
  }
  return requireOntologySession();
}

export async function readProjectOntologyData(projectSlug: string): Promise<OntologyResult<OntologyOverview>> {
  const session = await requireProjectSession(projectSlug);
  if ("status" in session) return session;
  const result = await session.supabase.rpc("ontology_project", { p_slug: projectSlug });
  return ontologyRpcResult(result, validateOntologyOverview);
}

export async function readProjectMembershipsData(): Promise<OntologyResult<OntologyProjectMembership[]>> {
  const session = await requireOntologySession();
  if ("status" in session) return session;
  const result = await session.supabase.rpc("ontology_projects");
  return ontologyRpcResult(result, validateOntologyProjects);
}
