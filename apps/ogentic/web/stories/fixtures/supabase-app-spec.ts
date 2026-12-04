import type { AppSpec } from "@contracts/domains/projects/api-components";
import { automationResources } from "./supabase-automation";
import { computeResources } from "./supabase-compute";
import { dataApis, dataResources } from "./supabase-data-api";
import { s3Resources } from "./supabase-s3";
import { vectorResources } from "./supabase-vectors";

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
