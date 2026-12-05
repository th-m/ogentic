import type { AppSpec } from "../../../contracts/domains/projects/api-components";
import { homepageContentPostgres } from "../../../ontology/projects/ogentic-homepage/generated/types.ts";

export const homepageTables = {
  content: homepageContentPostgres.table,
  metrics: "homepage_metrics",
  testimonials: "homepage_testimonials",
  projects: "ogentic_graph_projects",
  repositories: "ogentic_graph_repositories",
  nodes: "ogentic_graph_nodes",
  sources: "ogentic_graph_node_sources",
} as const;

const projectId = "homepage-supabase";
const tables = Object.values(homepageTables);
const homepageContentIri = "https://ogentic.com/ontology/homepage/HomepageContent";
const homepageOntologyIri = "https://ogentic.com/ontology/homepage";
const projectsOntologyIri = "https://ogentic.com/ontology/projects";
const componentsOntologyIri = "https://ogentic.com/ontology/components";
const homepageReader = "apps/ogentic/web/lib/homepage.ts";
const homepageApi = "apps/ogentic/web/lib/homepage-response.ts";
const homepageView = "apps/ogentic/web/components/homepage.tsx";
const homepageHero = "apps/ogentic/web/components/hero.tsx";
const projectsOntologyDatabase = "apps/ogentic/web/src/server/project-ontology.server.ts";
const projectsOntologyApi = "apps/ogentic/web/src/server/project-api.server.ts";
const projectsOntologyEditor = "features/projects/edit-ontology/ontology-editor.tsx";
const projectsComponentEditor = "features/projects/edit-components/component-editor.tsx";
const projectApiClient = "apps/ogentic/web/lib/aip-client.ts";

export const appSpec = {
  id: "ogentic-homepage",
  ontologyBindings: [
    { entityIri: homepageContentIri, layer: "database", module: "apps/ogentic/web/lib/homepage.ts" },
    { entityIri: homepageContentIri, layer: "api", module: "apps/ogentic/web/lib/homepage-response.ts" },
    { entityIri: homepageContentIri, layer: "ui", module: "apps/ogentic/web/components/homepage.tsx" },
    { entityIri: homepageContentIri, layer: "ui", module: "apps/ogentic/web/components/hero.tsx" },
    { entityIri: homepageContentIri, layer: "rust", module: "ontology/pilot/src/lib.rs" },
    { entityIri: `${homepageOntologyIri}/HomepageDataReaderConfiguration`, layer: "database", module: homepageReader },
    { entityIri: `${homepageOntologyIri}/HomepagePageConfiguration`, layer: "api", module: homepageApi },
    { entityIri: `${homepageOntologyIri}/HomepagePageConfiguration`, layer: "ui", module: "apps/ogentic/web/src/platform/published-platform.ts" },
    { entityIri: `${homepageOntologyIri}/HomepageReadResult`, layer: "database", module: homepageReader },
    { entityIri: `${homepageOntologyIri}/HomepageReadResult`, layer: "api", module: homepageApi },
    { entityIri: `${homepageOntologyIri}/PublishedPage`, layer: "api", module: homepageApi },
    { entityIri: `${homepageOntologyIri}/PublishedPage`, layer: "ui", module: homepageView },
    { entityIri: `${homepageOntologyIri}/PublishedPageCopy`, layer: "api", module: homepageReader },
    { entityIri: `${homepageOntologyIri}/PublishedPageCopy`, layer: "ui", module: homepageHero },
    { entityIri: `${projectsOntologyIri}/Project`, layer: "database", module: projectsOntologyDatabase },
    { entityIri: `${projectsOntologyIri}/Project`, layer: "api", module: projectsOntologyApi },
    { entityIri: `${projectsOntologyIri}/Project`, layer: "ui", module: "apps/ogentic/web/src/routes/projects.index.tsx" },
    { entityIri: `${projectsOntologyIri}/Project`, layer: "ui", module: projectsOntologyEditor },
    { entityIri: `${projectsOntologyIri}/OntologyDraft`, layer: "database", module: projectsOntologyDatabase },
    { entityIri: `${projectsOntologyIri}/OntologyDraft`, layer: "api", module: projectsOntologyApi },
    { entityIri: `${projectsOntologyIri}/OntologyDraft`, layer: "ui", module: projectsOntologyEditor },
    { entityIri: `${projectsOntologyIri}/VerifiedOntologyRevision`, layer: "database", module: projectsOntologyDatabase },
    { entityIri: `${projectsOntologyIri}/VerifiedOntologyRevision`, layer: "api", module: projectsOntologyApi },
    { entityIri: `${projectsOntologyIri}/VerifiedOntologyRevision`, layer: "ui", module: "features/projects/edit-ontology/history.tsx" },
    { entityIri: `${projectsOntologyIri}/ComponentConfiguration`, layer: "ui", module: "apps/ogentic/web/src/platform/components.ts" },
    { entityIri: `${componentsOntologyIri}/OntologyEditorConfig`, layer: "ui", module: projectsOntologyEditor },
    { entityIri: `${componentsOntologyIri}/ComponentEditorConfig`, layer: "ui", module: projectsComponentEditor },
    { entityIri: `${componentsOntologyIri}/OntologyApiConfig`, layer: "api", module: projectsOntologyDatabase },
    { entityIri: `${componentsOntologyIri}/ComponentGraphApiConfig`, layer: "api", module: projectsOntologyDatabase },
    { entityIri: `${projectsOntologyIri}/EditorReadRequest`, layer: "api", module: projectsOntologyDatabase },
    { entityIri: `${projectsOntologyIri}/EditorOperationReadRequest`, layer: "api", module: projectsOntologyDatabase },
    ...["EditorDraftState", "EditorOperationResult", "EditorOperationState", "EditorOpenPullRequestRequest", "EditorResourceState", "EditorSaveRequest", "EditorVerifyRequest"].flatMap((name) => {
      const entityIri = `${projectsOntologyIri}/${name}`;
      return [
        { entityIri, layer: "api" as const, module: projectsOntologyApi },
        { entityIri, layer: "ui" as const, module: name === "EditorSaveRequest" ? "features/projects/edit-components/component-graph-query.ts" : projectApiClient },
      ];
    }),
  ],
  resources: [
    { id: projectId, kind: "supabase-project", name: "Ogentic Homepage Supabase" },
    ...tables.map((name) => ({
      id: name,
      kind: "supabase-table" as const,
      name,
      projectId,
      schema: name === homepageTables.content ? homepageContentPostgres.schema : "public",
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
