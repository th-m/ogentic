import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import { Data, Effect } from "effect";
import { verifyPublishedHarnessGraph } from "../contracts/harness/graph.ts";
import { isRepositorySourcePath } from "../contracts/harness/registry.ts";

class ApplicationGraphError extends Data.TaggedError("ApplicationGraphError")<{
  message: string;
  cause: unknown;
}> {}

const root = fileURLToPath(new URL("../harness/projects/", import.meta.url));
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hex(value: unknown, length: number): value is string {
  return typeof value === "string" && value.length === length && /^[a-f0-9]+$/.test(value);
}

async function readRegularFile(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || await realpath(path) !== path) throw new Error(`Missing regular file ${path}`);
  return readFile(path);
}

function readRegistration(value: unknown, slug: string) {
  if (!object(value) || value.format !== "ogentic.application-registration.v1" || value.projectSlug !== slug ||
      typeof value.repository !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.repository) ||
      typeof value.repositoryId !== "string" || !/^[1-9][0-9]*$/.test(value.repositoryId) ||
      !hex(value.baseSha, 40) || !hex(value.graphDigest, 64) || !Array.isArray(value.sourceFiles) ||
      !Array.isArray(value.plannedSourceFiles)) {
    throw new Error(`Invalid application graph registration for ${slug}`);
  }
  const files = value.sourceFiles.map((source: unknown) => {
    if (!object(source) || typeof source.path !== "string" || !isRepositorySourcePath(source.path) ||
        !hex(source.blobSha, 40)) throw new Error(`Invalid pinned Git evidence for ${slug}`);
    return source.path;
  });
  const plannedSourceFiles = value.plannedSourceFiles.map((path: unknown) => {
    if (typeof path !== "string" || !isRepositorySourcePath(path)) throw new Error(`Invalid planned source for ${slug}`);
    return path;
  });
  const paths = [...files, ...plannedSourceFiles];
  if (new Set(paths).size !== paths.length) throw new Error(`Duplicate Git evidence for ${slug}`);
  return { repositoryId: value.repositoryId, baseSha: value.baseSha, graphDigest: value.graphDigest, files, plannedSourceFiles };
}

/** Validate a registered preview graph and return the exact bytes' SHA-256 for the run. */
export async function validateApplicationGraph(slug: string): Promise<string> {
  const prepared = Effect.tryPromise({
    try: async () => {
      if (!/^[a-z][a-z0-9-]{0,62}$/.test(slug) || slug.trim() !== slug) {
        throw new Error(`Invalid application slug: ${slug}`);
      }
      const directory = join(await realpath(root), slug);
      const registrationPath = join(directory, "registration.json");
      if (!lstatSync(registrationPath, { throwIfNoEntry: false })) {
        throw new Error(`Unregistered application graph: ${slug}`);
      }
      const [registrationBytes, graphBytes] = await Promise.all([
        readRegularFile(registrationPath),
        readRegularFile(join(directory, "graph.json")),
      ]);
      const registration = readRegistration(JSON.parse(utf8.decode(registrationBytes)), slug);
      const digest = createHash("sha256").update(graphBytes).digest("hex");
      if (digest !== registration.graphDigest) throw new Error(`Application graph digest mismatch for ${slug}`);
      const graph: JsonValue = JSON.parse(utf8.decode(graphBytes));
      if (!object(graph) || !object(graph.gitRevision) || graph.gitRevision.repositoryId !== registration.repositoryId ||
          graph.gitRevision.commitSha !== registration.baseSha || typeof graph.revisionId !== "string") {
        throw new Error(`Application graph revision does not match registration for ${slug}`);
      }
      const evidence = { files: registration.files, plannedSourceFiles: registration.plannedSourceFiles, ontologyProjections: [] };
      return { graph, digest, evidence };
    },
    catch: (cause) => new ApplicationGraphError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
  });

  return Effect.runPromise(prepared.pipe(Effect.flatMap(({ graph, digest, evidence }) =>
    verifyPublishedHarnessGraph(graph, evidence).pipe(Effect.flatMap((verified) => {
      // Layer and node types are established by the shared verifier before this scope check.
      const { nodes } = verified.toJson() as {
        nodes: Array<{ id: string; project?: JsonObject; environment?: { stage?: string } }>;
      };
      const environments = nodes.filter((node) => node.environment);
      if (!nodes.some((node) => node.id === slug && node.project) || environments.length !== 1 ||
          environments[0].environment?.stage !== "STAGE_PREVIEW") {
        const message = `Application graph ${slug} must declare its project and exactly one preview environment`;
        return Effect.fail(new ApplicationGraphError({ message, cause: undefined }));
      }
      return Effect.succeed(digest);
    })),
  )));
}
