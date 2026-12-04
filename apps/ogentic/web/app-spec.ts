import type { AppSpec } from "../../../contracts/domains/projects/api-components";

export const homepageTables = {
  content: "homepage_content",
  metrics: "homepage_metrics",
  testimonials: "homepage_testimonials",
  projects: "ogentic_graph_projects",
  repositories: "ogentic_graph_repositories",
  nodes: "ogentic_graph_nodes",
  sources: "ogentic_graph_node_sources",
} as const;

const projectId = "homepage-supabase";
const tables = Object.values(homepageTables);

export const appSpec = {
  id: "ogentic-homepage",
  resources: [
    { id: projectId, kind: "supabase-project", name: "Ogentic Homepage Supabase" },
    ...tables.map((name) => ({
      id: name,
      kind: "supabase-table" as const,
      name,
      projectId,
      schema: "public",
    })),
  ],
  apis: [{
    id: "homepage-data-api",
    kind: "postgrest",
    name: "Homepage Data API",
    projectId,
    tables: tables.map((tableId) => ({ tableId, operations: ["select"] })),
  }],
} satisfies AppSpec;
