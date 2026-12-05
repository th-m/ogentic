import { queryOptions } from "@tanstack/react-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import { AipError, draftEtag, isRecord, projectResourceName, projectResourcePath, runAipEffect } from "@contracts/domains/projects/aip";
import { decodeEditorSaveRequest, editorDraftState } from "@contracts/domains/projects/editor-operations";
import { isOntologyFiles, type EnqueueOntologyJob, type OntologyDraft, type OntologyJob, type OntologyOverview,
  type SaveOntologyDraft } from "@contracts/domains/projects/ontology";
import { decodeOperationJob, hasJobMetadata, hasProjectOverview, operationRequest, readServerReply, requestResource } from "@/lib/aip-client";
import { readProjectOntology } from "@/src/server/project-ontology";

export { AipError as OntologyRequestError };

function isOntologyJob(value: unknown): value is OntologyJob {
  return hasJobMetadata(value);
}

function decodeDraft(value: unknown, name: string): OntologyDraft {
  if (!isRecord(value) || value.name !== name || !isOntologyFiles(value.files)) {
    throw new TypeError("Invalid ontology draft");
  }
  const draft = editorDraftState({ name, etag: value.etag, version: value.version, updated_at: value.updated_at });
  return { version: draft.version, files: value.files, updated_at: draft.updated_at ?? null };
}

const readOverview = createIsomorphicFn()
  .server((projectSlug: string) => readServerReply((signal) => readProjectOntology({ data: { projectSlug }, signal })))
  .client((projectSlug: string) => {
    const name = projectResourceName(projectSlug, "ontology");
    return requestResource(projectResourcePath(projectSlug, "ontology"), (value): OntologyOverview => {
      if (!hasProjectOverview(value, name)) throw new TypeError("Invalid ontology overview");
      const draft = decodeDraft(value.draft, `${name}/draft`);
      return { ...value, draft } as OntologyOverview;
    });
  });

export function projectOntologyQueryOptions(projectSlug: string) {
  const queryKey = ["project-ontology", projectSlug] as const;
  return queryOptions<OntologyOverview, AipError, OntologyOverview, typeof queryKey>({
    queryKey,
    queryFn: ({ signal }) => runAipEffect(readOverview(projectSlug), signal),
    staleTime: 3000,
    retry: false,
  });
}

export function saveOntologyDraft(slug: string, { files }: SaveOntologyDraft, expectedVersion: number) {
  const name = `${projectResourceName(slug, "ontology")}/draft`;
  const request = decodeEditorSaveRequest({ name, etag: draftEtag(expectedVersion) });
  return runAipEffect(requestResource(`${projectResourcePath(slug, "ontology")}/draft?updateMask=files`,
    (value) => decodeDraft(value, name), { method: "PATCH", body: { ...request, files } }));
}

export function enqueueOntologyJob(slug: string, job: EnqueueOntologyJob) {
  const { path, body } = operationRequest(slug, "ontology", job);
  return runAipEffect(requestResource(path,
    (value) => decodeOperationJob(value, projectResourceName(slug, "ontology"), isOntologyJob), { method: "POST", body }));
}
