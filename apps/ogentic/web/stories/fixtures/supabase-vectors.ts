import type { VectorResource } from "@contracts/domains/projects/supabase/spec";

export const vectorResources = [
  {
    id: "example-document-embedding",
    kind: "supabase-vector-column",
    name: "Document embeddings",
    projectId: "example-supabase",
    tableId: "example-documents",
    column: "embedding",
    dimensions: 1536,
    distance: "cosine",
    index: "hnsw",
  },
  {
    id: "example-vector-bucket",
    kind: "supabase-vector-bucket",
    name: "semantic-archive",
    projectId: "example-supabase",
    indexes: [{ name: "document-search", dimensions: 1536, distance: "cosine" }],
  },
] satisfies readonly VectorResource[];
