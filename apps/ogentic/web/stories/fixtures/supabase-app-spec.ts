import type { AppSpec } from "@contracts/domains/projects/api-components";
import { automationResources } from "./supabase-automation.ts";
import { computeResources } from "./supabase-compute.ts";
import { dataApis, dataResources } from "./supabase-data-api.ts";
import { s3Resources } from "./supabase-s3.ts";
import { vectorResources } from "./supabase-vectors.ts";

export const exampleSupabaseAppSpec = {
  id: "example-supabase-app",
  resources: [
    { id: "example-supabase", kind: "supabase-project", name: "Example Supabase project" },
    ...dataResources,
    ...automationResources,
    ...s3Resources,
    ...vectorResources,
    ...computeResources,
  ],
  apis: dataApis,
} satisfies AppSpec;
