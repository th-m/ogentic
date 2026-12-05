import { queryOptions } from "@tanstack/react-query";
import type { EnqueueOntologyJob, OntologyDraft, OntologyJob, SaveOntologyDraft } from "@contracts/domains/projects/ontology";
import { readProjectOntology } from "@/src/server/project-ontology";

export class OntologyRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function projectOntologyQueryOptions(projectSlug: string) {
  return queryOptions({
    queryKey: ["project-ontology", projectSlug] as const,
    queryFn: async () => {
      const result = await readProjectOntology({ data: { projectSlug } });
      if (result.status !== 200) throw new OntologyRequestError(result.status, result.error);
      return result.data;
    },
    staleTime: 3000,
    retry: false,
  });
}

type OntologyWrite =
  | { method: "PUT"; body: SaveOntologyDraft; expectedVersion: number }
  | { method: "POST"; body: EnqueueOntologyJob };

async function request<Result>(path: string, action: OntologyWrite): Promise<Result> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (action.method === "PUT") headers.set("If-Match", `"${action.expectedVersion}"`);
  const response = await fetch(path, {
    method: action.method,
    body: JSON.stringify(action.body),
    headers,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new OntologyRequestError(response.status, data?.error ?? "Unable to load the project.");
  return data;
}

export function saveOntologyDraft(path: string, body: SaveOntologyDraft, expectedVersion: number) {
  return request<OntologyDraft>(path, { method: "PUT", body, expectedVersion });
}

export function enqueueOntologyJob(path: string, body: EnqueueOntologyJob) {
  return request<OntologyJob>(path, { method: "POST", body });
}
