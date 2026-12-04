import type { AutomationResource } from "@contracts/domains/projects/supabase/spec";

export const automationResources = [
  { id: "example-worker", kind: "supabase-edge-function", name: "process-queue", projectId: "example-supabase" },
  {
    id: "example-worker-job",
    kind: "supabase-cron",
    name: "Process queue",
    projectId: "example-supabase",
    schedule: "*/5 * * * *",
    targetId: "example-worker",
  },
  {
    id: "example-database-job",
    kind: "supabase-cron",
    name: "Refresh processing data",
    projectId: "example-supabase",
    schedule: "0 * * * *",
    targetId: "example-process",
  },
  {
    id: "example-queue",
    kind: "supabase-queue",
    name: "Document jobs",
    projectId: "example-supabase",
    producerIds: ["example-process"],
    consumerIds: ["example-worker"],
    visibilityTimeoutSeconds: 30,
  },
] as const satisfies readonly AutomationResource[];
