import { createFileRoute } from "@tanstack/react-router";
import {
  isOntologyFiles,
  type EnqueueOntologyJob,
  type SaveOntologyDraft,
} from "@contracts/domains/projects/ontology";
import { privateProjectHeaders } from "../project-navigation";
import {
  ontologyFailure,
  ontologyRpcResult,
  readProjectOntologyData,
  requireProjectSession,
  validateOntologyDraft,
  type OntologyResult,
} from "../server/project-ontology.server";

const maxRequestBytes = 1024 * 1024 + 512;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function response<Data>(result: OntologyResult<Data>) {
  const body = result.status === 200 ? result.data : { error: result.error };
  return Response.json(body, { status: result.status, headers: privateProjectHeaders });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

async function readRequest(request: Request): Promise<unknown> {
  if (request.headers.get("sec-fetch-site") === "cross-site") return null;
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode());
      size += value.byteLength;
      if (size > maxRequestBytes) return null;
      json += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

function isSaveRequest(body: unknown): body is SaveOntologyDraft {
  return isRecord(body) && isOntologyFiles(body.files);
}

function isJobRequest(body: unknown): body is EnqueueOntologyJob {
  if (!isRecord(body) || !isVersion(body.expectedVersion)) return false;
  return (body.kind === "verify" && body.revisionId === undefined) ||
    (body.kind === "open_pr" && typeof body.revisionId === "string" && uuidPattern.test(body.revisionId));
}

export const Route = createFileRoute("/api/projects/$projectSlug/ontology")({
  server: {
    handlers: {
      GET: async ({ params: { projectSlug } }) => response(await readProjectOntologyData(projectSlug)),
      PUT: async ({ request, params: { projectSlug } }) => {
        const session = await requireProjectSession(projectSlug);
        if ("status" in session) return response(session);

        const match = /^"(0|[1-9][0-9]*)"$/.exec(request.headers.get("if-match") ?? "");
        const expectedVersion = match ? Number(match[1]) : undefined;
        if (!isVersion(expectedVersion)) return response(ontologyFailure(428));
        const body = await readRequest(request);
        if (!isSaveRequest(body)) return response(ontologyFailure(422));

        const result = await session.supabase.rpc("ontology_save_draft", {
          p_slug: projectSlug,
          p_expected_version: expectedVersion,
          p_files: body.files,
        });
        return response(ontologyRpcResult(result, validateOntologyDraft));
      },
      POST: async ({ request, params: { projectSlug } }) => {
        const session = await requireProjectSession(projectSlug);
        if ("status" in session) return response(session);

        const body = await readRequest(request);
        if (!isJobRequest(body)) return response(ontologyFailure(422));
        const result = await session.supabase.rpc("ontology_enqueue", {
          p_slug: projectSlug,
          p_expected_version: body.expectedVersion,
          p_kind: body.kind,
          p_revision_id: body.revisionId ?? null,
        });
        return response(ontologyRpcResult(result));
      },
    },
  },
});
