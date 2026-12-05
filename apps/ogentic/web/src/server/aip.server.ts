import { Effect } from "effect";
import { AipError, errorStatus, isRecord, runAipEffect, type AipReply } from "@contracts/domains/projects/aip";

const maxRequestBytes = 1024 * 1024 + 1024;

export async function aipReply<Data>(work: Effect.Effect<Data, AipError>, signal: AbortSignal): Promise<AipReply<Data>> {
  try {
    return { ok: true, data: await runAipEffect(work, signal) };
  } catch (error) {
    if (signal.aborted) throw error;
    return { ok: false, error: errorStatus(error instanceof AipError ? error : new AipError({
      code: "INTERNAL", reason: "INTERNAL_ERROR", message: "The request could not be completed.",
    })) };
  }
}

export async function respondAip<Data>(
  request: Request,
  work: Effect.Effect<Data, AipError>,
  cacheControl = "private, no-store",
) {
  const result = await aipReply(work, request.signal);
  const headers = { "Cache-Control": cacheControl };
  return result.ok
    ? Response.json(result.data, { headers })
    : Response.json({ error: result.error }, { status: result.error.code, headers });
}

export function invalidArgument(reason: string, message: string) {
  return new AipError({ code: "INVALID_ARGUMENT", reason, message });
}

export function paginate<Data>(request: Request, scope: string, entries: readonly Data[]) {
  return Effect.try({
    try: () => {
      const { searchParams } = new URL(request.url);
      const sizes = searchParams.getAll("pageSize");
      const tokens = searchParams.getAll("pageToken");
      if (sizes.length > 1 || tokens.length > 1 || (sizes[0] !== undefined && !/^[0-9]{1,9}$/.test(sizes[0]))) {
        throw new Error("Invalid pagination parameters");
      }
      const limit = Math.min(Number(sizes[0] ?? 0) || 50, 100);
      let offset = 0;
      if (tokens[0]) {
        if (tokens[0].length > 400 || !/^[A-Za-z0-9_-]+$/.test(tokens[0])) throw new Error("Invalid token encoding");
        const bytes = Buffer.from(tokens[0], "base64url");
        if (bytes.toString("base64url") !== tokens[0]) throw new Error("Noncanonical token encoding");
        const token: unknown = JSON.parse(bytes.toString("utf8"));
        if (!isRecord(token) || token.scope !== scope || typeof token.offset !== "number" ||
          !Number.isSafeInteger(token.offset) || token.offset < 1) throw new Error("Token belongs to a different collection");
        offset = token.offset;
      }
      const items = entries.slice(offset, offset + limit);
      const nextPageToken = offset + limit < entries.length
        ? Buffer.from(JSON.stringify({ scope, offset: offset + limit })).toString("base64url")
        : undefined;
      return { items, nextPageToken };
    },
    catch: () => invalidArgument("INVALID_PAGINATION", "Supply a valid page size and a page token for this collection."),
  });
}

async function readJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing request body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode());
      size += value.byteLength;
      if (size > maxRequestBytes) throw new Error("Request exceeds size limit");
      json += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

export function readAipJson(request: Request) {
  return Effect.gen(function* () {
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return yield* new AipError({ code: "PERMISSION_DENIED", reason: "CROSS_SITE_REQUEST", message: "Cross-site writes are disabled." });
    }
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return yield* invalidArgument("JSON_REQUIRED", "Send an application/json request body.");
    }
    const body = yield* Effect.tryPromise({
      try: () => readJson(request),
      catch: () => invalidArgument("INVALID_JSON", "Send valid JSON within the request size limit."),
    });
    if (!isRecord(body)) return yield* invalidArgument("OBJECT_REQUIRED", "Send a JSON object.");
    return body;
  });
}
