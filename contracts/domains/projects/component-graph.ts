import type { JsonValue } from "@bufbuild/protobuf";
import type { OntologyDiagnostic, OntologyJob, OntologyProject, OntologyRole } from "./ontology.ts";

export type ComponentGraphDraft = {
  version: number;
  graph: JsonValue | null;
  updated_at: string | null;
};

export type ComponentGraphReport = {
  verified: boolean;
  diagnostics: OntologyDiagnostic[];
};

export type ComponentGraphJob = Omit<OntologyJob, "report"> & { report: ComponentGraphReport | null };

export type ComponentGraphRevision = {
  id: string;
  digest: string;
  base_sha: string;
  draft_version: number;
  created_at: string;
  graph: JsonValue;
  report: ComponentGraphReport;
};

export type ComponentGraphRelease = {
  commit_sha: string;
  revision_id: string;
  published_at: string;
};

export type ComponentGraphDeployment = {
  environment: string;
  revision_id: string;
  commit_sha: string;
  action: "record" | "rollback";
  activated_at: string;
};

export type ComponentGraphOverview = {
  project: OntologyProject;
  role: OntologyRole;
  draft: ComponentGraphDraft;
  jobs: ComponentGraphJob[];
  revisions: ComponentGraphRevision[];
  component_revisions: JsonValue[];
  releases: ComponentGraphRelease[];
  deployments: ComponentGraphDeployment[];
};
