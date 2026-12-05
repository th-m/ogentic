import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { JsonValue } from "@bufbuild/protobuf";
import { HarnessGraphError, verifyPublishedHarnessGraph, type HarnessGraphEvidence } from "./graph.ts";

/** Use the digest from an authorized publication receipt and evidence from its merged Git tree. */
export function readPublishedHarnessRelease(graphJson: string, publishedDigest: string, evidence: HarnessGraphEvidence) {
  const checked = Effect.try({
    try: () => {
      const digest = createHash("sha256").update(graphJson).digest("hex");
      if (digest !== publishedDigest) throw new Error("Graph bytes do not match the published digest");
      const document: JsonValue = JSON.parse(graphJson);
      if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error("Expected a graph object");
      return { ...document, revisionId: digest };
    },
    catch: (cause) => new HarnessGraphError({
      code: "invalid-release-graph", path: "revisionId", message: cause instanceof Error ? cause.message : String(cause), cause,
    }),
  });
  return checked.pipe(Effect.flatMap((graph) => verifyPublishedHarnessGraph(graph, {
    files: evidence.files, ontologyProjections: evidence.ontologyProjections,
  })));
}
