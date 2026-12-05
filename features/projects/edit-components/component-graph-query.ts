import type { JsonValue } from "@bufbuild/protobuf";
import { queryOptions } from "@tanstack/react-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import {
  AipError, draftEtag, isJsonValue, isRecord, projectResourceName, projectResourcePath, runAipEffect,
} from "@contracts/domains/projects/aip";
import { decodeEditorSaveRequest, editorDraftState } from "@contracts/domains/projects/editor-operations";
import type { ComponentGraphDraft, ComponentGraphJob, ComponentGraphOverview } from "@contracts/domains/projects/component-graph";
import type { EnqueueOntologyJob } from "@contracts/domains/projects/ontology";
import { decodeOperationJob, hasJobMetadata, hasProjectOverview, operationRequest, readServerReply, requestResource } from "@/lib/aip-client";
import { readProjectComponentGraph } from "@/src/server/project-ontology";

export { AipError as ComponentGraphRequestError };

function isComponentGraphJob(value: unknown): value is ComponentGraphJob {
  return hasJobMetadata(value);
}

function decodeDraft(value: unknown, name: string): ComponentGraphDraft {
  if (!isRecord(value) || value.name !== name || !isJsonValue(value.graph)) {
    throw new TypeError("Invalid component graph draft");
  }
  const draft = editorDraftState({ name, etag: value.etag, version: value.version, updated_at: value.updated_at });
  return { version: draft.version, graph: value.graph, updated_at: draft.updated_at ?? null };
}

const readOverview = createIsomorphicFn()
  .server((projectSlug: string) => readServerReply((signal) => readProjectComponentGraph({ data: { projectSlug }, signal })))
  .client((projectSlug: string) => {
    const name = projectResourceName(projectSlug, "componentGraph");
    return requestResource(projectResourcePath(projectSlug, "componentGraph"), (value): ComponentGraphOverview => {
      if (!hasProjectOverview(value, name) || !Array.isArray(value.component_revisions)) throw new TypeError("Invalid graph overview");
      const draft = decodeDraft(value.draft, `${name}/draft`);
      return { ...value, draft } as ComponentGraphOverview;
    });
  });

export function componentGraphQueryOptions(projectSlug: string) {
  const queryKey = ["component-graph", projectSlug] as const;
  return queryOptions<ComponentGraphOverview, AipError, ComponentGraphOverview, typeof queryKey>({
    queryKey,
    queryFn: ({ signal }) => runAipEffect(readOverview(projectSlug), signal),
    staleTime: 3000,
    retry: false,
  });
}

export function saveComponentGraphDraft(slug: string, graph: JsonValue, expectedVersion: number) {
  const name = `${projectResourceName(slug, "componentGraph")}/draft`;
  const request = decodeEditorSaveRequest({ name, etag: draftEtag(expectedVersion) });
  return runAipEffect(requestResource(`${projectResourcePath(slug, "componentGraph")}/draft?updateMask=graph`,
    (value) => decodeDraft(value, name), { method: "PATCH", body: { ...request, graph } }));
}

export function enqueueComponentGraphJob(slug: string, job: EnqueueOntologyJob) {
  const { path, body } = operationRequest(slug, "componentGraph", job);
  return runAipEffect(requestResource(path,
    (value) => decodeOperationJob(value, projectResourceName(slug, "componentGraph"), isComponentGraphJob), { method: "POST", body }));
}
