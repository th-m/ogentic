import {
  isOntologyFiles,
  ontologyProjectSlug,
  type EnqueueOntologyJob,
  type SaveOntologyDraft,
} from "@contracts/domains/projects/ontology";
import {
  ontologyErrorMessage,
  ontologyErrorStatus,
  ontologyServerClient,
  validateOntologyDraft,
  validateOntologyOverview,
  validateOntologyResult,
} from "@/lib/ontology-server";

type Context = { params: Promise<{ projectSlug: string }> };

const maxRequestBytes = 1024 * 1024 + 512;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function response(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function errorResponse(status: number) {
  return response({ error: ontologyErrorMessage(status) }, status);
}

async function projectRequest(context: Context) {
  const { projectSlug } = await context.params;
  if (!ontologyProjectSlug.test(projectSlug)) return errorResponse(404);
  const supabase = await ontologyServerClient(true);
  if (!supabase) return errorResponse(503);
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims.sub) return errorResponse(401);
  return { supabase, projectSlug };
}

function rpcResponse({ data, error }: { data: unknown; error: { code: string } | null }) {
  if (!error && data !== null) return response(data);
  return errorResponse(error ? ontologyErrorStatus(error.code) : 502);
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

export async function GET(_: Request, context: Context) {
  const project = await projectRequest(context);
  if (project instanceof Response) return project;
  const result = await project.supabase.rpc("ontology_project", { p_slug: project.projectSlug });
  return rpcResponse(validateOntologyResult(result, validateOntologyOverview));
}

export async function PUT(request: Request, context: Context) {
  const project = await projectRequest(context);
  if (project instanceof Response) return project;
  const match = /^"(0|[1-9][0-9]*)"$/.exec(request.headers.get("if-match") ?? "");
  const expectedVersion = match ? Number(match[1]) : undefined;
  if (!isVersion(expectedVersion)) return errorResponse(428);
  const body = await readRequest(request);
  if (!isSaveRequest(body)) return errorResponse(422);
  const result = await project.supabase.rpc("ontology_save_draft", {
    p_slug: project.projectSlug,
    p_expected_version: expectedVersion,
    p_files: body.files,
  });
  return rpcResponse(validateOntologyResult(result, validateOntologyDraft));
}

export async function POST(request: Request, context: Context) {
  const project = await projectRequest(context);
  if (project instanceof Response) return project;
  const body = await readRequest(request);
  if (!isJobRequest(body)) return errorResponse(422);
  return rpcResponse(await project.supabase.rpc("ontology_enqueue", {
    p_slug: project.projectSlug,
    p_expected_version: body.expectedVersion,
    p_kind: body.kind,
    p_revision_id: body.revisionId ?? null,
  }));
}
