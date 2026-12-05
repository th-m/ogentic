import type { AppResource } from "../api-components";

type Identity = { id: string; name: string };
type ProjectResource = Identity & { projectId: string };

export type SupabaseProject = Identity & { kind: "supabase-project" };
export type SupabaseTable = ProjectResource & { kind: "supabase-table"; schema: string };
export type TableOperation = "select" | "insert" | "update" | "delete";

export const postgrestResponseProfile = {
  profile: "supabase-postgrest-v1",
  rows: { statuses: [200, 206], mediaType: "application/json", schema: "array-of-bound-row-schema", responseHeaders: ["Content-Range"] },
  singleRow: { statuses: [200], mediaType: "application/vnd.pgrst.object+json", schema: "bound-row-schema" },
  writeWithoutRepresentation: { statuses: [201, 204], body: "none", responseHeaders: ["Location", "Preference-Applied"] },
  failure: { mediaType: "application/json", schema: "PostgrestError" },
} as const;

export type PostgrestApi = ProjectResource & {
  kind: "postgrest";
  tables?: readonly { tableId: string; operations: readonly TableOperation[] }[];
  rpcs?: readonly { functionId: string }[];
  authId?: string;
};

export type ResolvedPostgrestApi = Identity & {
  kind: "postgrest";
  project: string;
  tables: { id: string; qualifiedName: string; path: string; operations: readonly TableOperation[] }[];
  rpcs?: readonly { id: string; signature: string; path: string }[];
  auth?: string;
};

export type DataResource = ProjectResource & (
  | { kind: "supabase-function"; schema: string; arguments: readonly string[] }
  | { kind: "supabase-auth"; signInMethods: readonly string[] }
);

export type AutomationResource = ProjectResource & (
  | { kind: "supabase-edge-function" }
  | { kind: "supabase-cron"; schedule: string; targetId: string }
  | { kind: "supabase-queue"; producerIds: readonly string[]; consumerIds: readonly string[]; visibilityTimeoutSeconds: number }
);

export type S3Resource = ProjectResource & {
  kind: "supabase-s3-wrapper";
  bucket: string;
  region: string;
  objectKey: string;
  format: "csv" | "jsonl" | "parquet";
  foreignTable: { schema: string; name: string };
  credentialRefs: { accessKeyId: string; secretAccessKey: string };
  operations?: readonly "select"[];
};

export type VectorResource = ProjectResource & (
  | {
      kind: "supabase-vector-column";
      tableId: string;
      column: string;
      dimensions: number;
      distance: "cosine" | "l2" | "inner-product";
      index?: "hnsw" | "ivfflat";
    }
  | {
      kind: "supabase-vector-bucket";
      indexes: readonly { name: string; dimensions: number; distance: "cosine" | "euclidean" }[];
    }
);

export type ComputeResource =
  | (ProjectResource & { kind: "supabase-database-compute"; region: string; size: string })
  | (ProjectResource & { kind: "supabase-read-replica"; primaryId: string; region: string })
  | (Identity & { kind: "postgres-database" })
  | (Identity & { kind: "postgres-age-graph"; targetId: string; graph: string });

export type SupabaseIntegrationResource = DataResource | AutomationResource | S3Resource | VectorResource | ComputeResource;
export type ResourceLookup = (id: string) => AppResource;

export type ResolvedSupabaseResource = Identity & {
  kind: SupabaseIntegrationResource["kind"];
  label: string;
  details: readonly { label: string; value: string }[];
  connections: readonly { label: string; targetId: string; targetName: string }[];
  capability?: { requirement: string; status: "unverified" };
};

export function resourceOfKind<Kind extends AppResource["kind"]>(
  resourceFor: ResourceLookup,
  id: string,
  kind: Kind,
): AppResource & { kind: Kind } {
  const resource = resourceFor(id);
  if (resource.kind !== kind) throw new Error(`Resource "${id}" must be a ${kind}, found ${resource.kind}`);
  return resource as AppResource & { kind: Kind };
}

export function projectResource(resourceFor: ResourceLookup, id: string, projectId: string) {
  const resource = resourceFor(id);
  if (!("projectId" in resource) || resource.projectId !== projectId) {
    throw new Error(`Resource "${id}" must belong to Supabase project "${projectId}"`);
  }
  return resource;
}

export function connection(label: string, target: Identity) {
  return { label, targetId: target.id, targetName: target.name };
}
