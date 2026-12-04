import {
  connection,
  resourceOfKind,
  type ResolvedSupabaseResource,
  type ResourceLookup,
  type S3Resource,
} from "./spec.ts";

export function resolveS3Resource(
  resource: S3Resource,
  resourceFor: ResourceLookup,
): ResolvedSupabaseResource {
  const project = resourceOfKind(resourceFor, resource.projectId, "supabase-project");
  const requiredFields = [
    ["bucket", resource.bucket],
    ["region", resource.region],
    ["object key", resource.objectKey],
    ["foreign table schema", resource.foreignTable.schema],
    ["foreign table name", resource.foreignTable.name],
    ["Vault access key reference", resource.credentialRefs.accessKeyId],
    ["Vault secret key reference", resource.credentialRefs.secretAccessKey],
  ] as const;
  for (const [label, value] of requiredFields) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`S3 Wrapper requires a nonempty ${label}`);
    }
  }

  if (!["csv", "jsonl", "parquet"].includes(resource.format)) {
    throw new Error("S3 Wrapper format must be csv, jsonl, or parquet");
  }
  if (resource.operations && (resource.operations.length !== 1 || resource.operations[0] !== "select")) {
    throw new Error("S3 Wrapper supports only SELECT");
  }

  return {
    id: resource.id,
    name: resource.name,
    kind: resource.kind,
    label: "Supabase S3 Wrapper",
    details: [
      { label: "Source", value: "External S3 object" },
      { label: "Region", value: resource.region },
      { label: "Format", value: resource.format.toUpperCase() },
      { label: "Foreign table", value: `${resource.foreignTable.schema}.${resource.foreignTable.name}` },
      { label: "Operation", value: "SELECT" },
    ],
    connections: [connection("Supabase project", project)],
  };
}
