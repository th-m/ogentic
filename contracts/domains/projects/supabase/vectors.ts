import {
  connection,
  resourceOfKind,
  type ResolvedSupabaseResource,
  type ResourceLookup,
  type VectorResource,
} from "./spec.ts";

const postgresDistances = new Set(["cosine", "l2", "inner-product"]);
const bucketDistances = new Set(["cosine", "euclidean"]);
const postgresIndexes = new Set(["hnsw", "ivfflat"]);
const storageVectorName = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

function checkDimensions(dimensions: number, maximum: number, label: string) {
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > maximum) {
    throw new Error(`${label} requires a whole number of dimensions from 1 to ${maximum}`);
  }
}

export function resolveVectorResource(
  resource: VectorResource,
  resourceFor: ResourceLookup,
): ResolvedSupabaseResource {
  const project = resourceOfKind(resourceFor, resource.projectId, "supabase-project");
  const { id, kind, name } = resource;

  if (resource.kind === "supabase-vector-column") {
    const table = resourceOfKind(resourceFor, resource.tableId, "supabase-table");
    if (table.projectId !== project.id) {
      throw new Error(`Table "${table.id}" must belong to Supabase project "${project.id}"`);
    }
    if (!resource.column.trim()) throw new Error("A pgvector column name must be nonempty");
    if (!postgresDistances.has(resource.distance)) {
      throw new Error(`Unsupported pgvector distance "${resource.distance}"`);
    }
    if (resource.index !== undefined && !postgresIndexes.has(resource.index)) {
      throw new Error(`Unsupported pgvector index "${resource.index}"`);
    }
    checkDimensions(resource.dimensions, resource.index ? 2000 : 16000, "A pgvector column");

    const details = [
      { label: "Column", value: `${table.schema}.${table.name}.${resource.column}` },
      { label: "Dimensions", value: String(resource.dimensions) },
      { label: "Distance", value: resource.distance },
    ];
    if (resource.index) details.push({ label: "Index", value: resource.index });
    return {
      id, kind, name,
      label: "pgvector column",
      details,
      connections: [connection("Table", table), connection("Supabase project", project)],
      capability: { requirement: "pgvector extension", status: "unverified" },
    };
  }

  if (!storageVectorName.test(resource.name)) {
    throw new Error(`Invalid Vector Bucket name "${resource.name}"`);
  }
  const indexNames = new Set<string>();
  const details = resource.indexes.map((index) => {
    if (!storageVectorName.test(index.name)) throw new Error(`Invalid Vector Bucket index name "${index.name}"`);
    if (indexNames.has(index.name)) throw new Error(`Duplicate Vector Bucket index "${index.name}"`);
    indexNames.add(index.name);
    if (!bucketDistances.has(index.distance)) {
      throw new Error(`Unsupported Vector Bucket distance "${index.distance}"`);
    }
    checkDimensions(index.dimensions, 4096, `Vector Bucket index "${index.name}"`);
    return { label: index.name, value: `${index.dimensions} dimensions · ${index.distance}` };
  });

  return {
    id, kind, name,
    label: "Supabase Vector Bucket",
    details,
    connections: [connection("Supabase project", project)],
    capability: { requirement: "Supabase Storage Vector Buckets", status: "unverified" },
  };
}
