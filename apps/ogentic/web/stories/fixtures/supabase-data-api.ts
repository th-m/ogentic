import type { DataResource, PostgrestApi, SupabaseTable } from "@contracts/domains/projects/supabase/spec";

export const dataResources = [
  {
    id: "example-documents",
    kind: "supabase-table",
    name: "documents",
    projectId: "example-supabase",
    schema: "public",
  },
  {
    id: "example-process",
    kind: "supabase-function",
    name: "process_documents",
    projectId: "example-supabase",
    schema: "public",
    arguments: [],
  },
  {
    id: "example-auth",
    kind: "supabase-auth",
    name: "Example Auth",
    projectId: "example-supabase",
    signInMethods: ["Email"],
  },
] satisfies readonly (DataResource | SupabaseTable)[];

export const dataApis = [{
  id: "example-data-api",
  kind: "postgrest",
  name: "Example Documents API",
  projectId: "example-supabase",
  tables: [{ tableId: "example-documents", operations: ["select"] }],
  rpcs: [{ functionId: "example-process" }],
  authId: "example-auth",
}] satisfies readonly PostgrestApi[];
