import type {
  OntologyDraft as VerifiedDraftModel,
  OntologyDraftCompatibilityVersion,
  Project,
  ProjectCompatibilityVersion,
  VerifiedOntologyRevision,
  VerifiedOntologyRevisionCompatibilityVersion,
} from "../../../ontology/projects/ogentic-projects/generated/types.ts";
import type { VerifiedEntity } from "./api-components.ts";

export type OntologyRole = "viewer" | "editor" | "maintainer";
export type OntologyFiles = Record<string, string>;

export type OntologyProject = VerifiedEntity<Project, ProjectCompatibilityVersion,
  "bd3304458594d483a693d42977dd288c1402179fe4eb672587a7eb40286390df">;

export type OntologyProjectMembership = OntologyProject & { role: OntologyRole };

type VerifiedDraft = VerifiedEntity<VerifiedDraftModel, OntologyDraftCompatibilityVersion,
  "61398fda66b3d6df49cd05770f14bd68ec5a3d31f384be3dffd6b742a557f9f1">;

export type OntologyDraft = Omit<VerifiedDraft, "updated_at"> & {
  files: OntologyFiles;
  updated_at: NonNullable<VerifiedDraft["updated_at"]> | null;
};

export type OntologyDiagnostic = {
  severity: string;
  code: string;
  message: string;
  path: string | null;
  line: number | null;
};

export type OntologyChange = {
  entityIri: string;
  name: string;
  kind: "added" | "changed" | "removed";
  category: "additive" | "breaking" | "review";
};

export type OntologyVerification = {
  verified: boolean;
  diagnostics: OntologyDiagnostic[];
  changes?: OntologyChange[];
  manifest: null | {
    revision: string;
    ontologyIri?: string;
    entities: Record<string, { name: string; compatibilityVersion: string }>;
  };
};

export type OntologyJobKind = "verify" | "open_pr";
export type OntologyJobStatus = "queued" | "running" | "succeeded" | "failed" | "stale";

export type OntologyJob = {
  id: string;
  kind: OntologyJobKind;
  status: OntologyJobStatus;
  draft_version: number;
  revision_id: string | null;
  report: OntologyVerification | null;
  error: string | null;
  pr_number: number | null;
  pr_url: string | null;
  pr_state: string | null;
  checks_state: string | null;
  created_at: string;
  updated_at: string;
};

export type OntologyRevision = VerifiedEntity<VerifiedOntologyRevision, VerifiedOntologyRevisionCompatibilityVersion,
  "306b1dce117c1796208abd3302eb9e3e5e7e05c443056c9d43068320ef0aea75"> & {
  report: OntologyVerification;
};

export type OntologyRelease = {
  environment: string;
  commit_sha: string;
  revision_id: string;
  deployed_at: string;
};

export type OntologyOverview = {
  project: OntologyProject;
  role: OntologyRole;
  draft: OntologyDraft;
  jobs: OntologyJob[];
  revisions: OntologyRevision[];
  releases: OntologyRelease[];
};

export type SaveOntologyDraft = { files: OntologyFiles };
export type EnqueueOntologyJob = { expectedVersion: number } & (
  | { kind: "verify"; revisionId?: never }
  | { kind: "open_pr"; revisionId: string }
);

export const ontologyProjectSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isOntologySourcePath(path: string): boolean {
  if (path === "fixtures.json" || path === "ontology.lock") return true;
  return path.length <= 240 && path.endsWith(".proto") && !path.startsWith("google/") && !path.startsWith("ogentic/ontology/") &&
    /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.proto$/.test(path);
}

export function isOntologyFiles(value: unknown): value is OntologyFiles {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([path, text]) => isOntologySourcePath(path) && typeof text === "string");
}
