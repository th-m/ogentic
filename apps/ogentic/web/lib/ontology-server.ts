import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  isOntologyFiles,
  type OntologyDraft,
  type OntologyOverview,
  type OntologyProjectMembership,
  type OntologyRole,
} from "@contracts/domains/projects/ontology";
import { decodeOntologyDraft, decodeProject, decodeVerifiedOntologyRevision } from "../../../../ontology/projects/ogentic-projects/generated/types.ts";
import { createOntologySession } from "./ontology-session";

export async function ontologyServerClient(writeCookies = false) {
  const store = await cookies();
  return createOntologySession({
    getAll: () => store.getAll(),
    setAll: (updates) => {
      if (writeCookies) {
        for (const { name, value, options } of updates) store.set(name, value, options);
      }
    },
  });
}

export async function requireOntologySession(returnPath: string) {
  const client = await ontologyServerClient();
  if (!client) return null;
  const { data } = await client.auth.getClaims();
  if (!data?.claims.sub) redirect(`/projects/sign-in?next=${encodeURIComponent(returnPath)}`);
  return client;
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

export function validateOntologyOverview({ project, role, draft, revisions, ...fields }: OntologyOverview): OntologyOverview {
  return {
    ...fields,
    project: decodeProject(project),
    role: validateRole(role),
    draft: validateOntologyDraft(draft),
    revisions: revisions.map(({ report, ...revision }) => ({ ...decodeVerifiedOntologyRevision(revision), report })),
  };
}

export function validateOntologyProjects(projects: OntologyProjectMembership[]): OntologyProjectMembership[] {
  return projects.map(({ role, ...project }) => ({ ...decodeProject(project), role: validateRole(role) }));
}

export function validateOntologyResult<Data>(
  result: { data: Data | null; error: { code: string } | null },
  validate: (data: Data) => Data,
) {
  if (result.error || result.data === null) return result;
  try {
    return { data: validate(result.data), error: null };
  } catch {
    return { data: null, error: { code: "invalid_ontology_response" } };
  }
}

const publicErrors: Record<number, string> = {
  401: "Sign in to access this project.",
  403: "Your project role cannot make this change.",
  404: "Project not found.",
  409: "The draft or its verification changed. Reload the draft and retry.",
  422: "The request contains unsupported ontology files or invalid data.",
  428: "Supply the current draft version before saving.",
  502: "Projects are temporarily unavailable.",
  503: "Projects are not configured.",
};

export function ontologyErrorStatus(code: string): number {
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

export function ontologyErrorMessage(status: number): string {
  return publicErrors[status] ?? "Unable to complete the request.";
}
