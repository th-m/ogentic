import { readFileSync } from "node:fs";
import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import { verifyPublishedHarnessGraph } from "./graph.ts";
import type { HarnessGraphEvidence, OntologyProjectionEvidence } from "./graph.ts";

function isObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTextList(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function readEvidence(value: JsonValue | undefined): HarnessGraphEvidence {
  if (!isObject(value) || !isTextList(value.files) || !Array.isArray(value.ontologyProjections)) {
    throw new Error("Expected checked Git files and ontology projection evidence");
  }
  const plannedSourceFiles = isTextList(value.plannedSourceFiles) ? value.plannedSourceFiles : undefined;
  if (value.plannedSourceFiles !== undefined && plannedSourceFiles === undefined) {
    throw new Error("Expected planned Git files to be an array of paths");
  }
  const ontologyProjections = value.ontologyProjections.map((artifact): OntologyProjectionEvidence => {
    if (!isObject(artifact) || typeof artifact.path !== "string" || typeof artifact.ontologyDigest !== "string" ||
        !isObject(artifact.projections)) {
      throw new Error("Invalid ontology projection artifact evidence");
    }
    const projections = Object.fromEntries(Object.entries(artifact.projections).map(([iri, projection]) => {
      if (!isObject(projection) || typeof projection.projectionId !== "string" ||
          typeof projection.compatibilityVersion !== "string" || !isObject(projection.schema)) {
        throw new Error(`Invalid ontology projection evidence for "${iri}"`);
      }
      return [iri, {
        projectionId: projection.projectionId,
        compatibilityVersion: projection.compatibilityVersion,
        schema: projection.schema,
      }];
    }));
    return { path: artifact.path, ontologyDigest: artifact.ontologyDigest, projections };
  });
  return { files: value.files, plannedSourceFiles, ontologyProjections };
}

function reject(code: string, message: string, path?: string) {
  console.log(JSON.stringify({ errors: [{ severity: "error", code, message, path }] }));
  process.exitCode = 1;
}

try {
  const input: JsonValue = JSON.parse(readFileSync(0, "utf8"));
  if (!isObject(input) || !isObject(input.graph)) throw new Error("Expected a graph and verification evidence");
  const result = Effect.runSync(Effect.either(verifyPublishedHarnessGraph(input.graph, readEvidence(input.evidence))));
  if (result._tag === "Left") {
    reject(result.left.code, result.left.message, result.left.path);
  } else {
    console.log(JSON.stringify({ graph: result.right.toExportJson(), diagnostics: result.right.diagnostics }));
  }
} catch (error) {
  reject("invalid-verification-input", error instanceof Error ? error.message : "Invalid graph verification input");
}
