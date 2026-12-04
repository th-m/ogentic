import type { ComputeResource } from "@contracts/domains/projects/supabase/spec";

export const computeResources = [
  {
    id: "example-supabase-primary",
    name: "Primary database",
    kind: "supabase-database-compute",
    projectId: "example-supabase",
    region: "us-east-1",
    size: "Small",
  },
  {
    id: "example-supabase-replica",
    name: "Reporting replica",
    kind: "supabase-read-replica",
    projectId: "example-supabase",
    primaryId: "example-supabase-primary",
    region: "eu-west-1",
  },
  {
    id: "example-age-postgres",
    name: "Catalog Postgres",
    kind: "postgres-database",
  },
  {
    id: "example-product-graph",
    name: "Product relationships",
    kind: "postgres-age-graph",
    targetId: "example-age-postgres",
    graph: "product_relationships",
  },
] as const satisfies readonly ComputeResource[];
