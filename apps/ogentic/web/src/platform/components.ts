import type { VerifiedEntity } from "../../../../../contracts/domains/projects/api-components.ts";
import type { ComponentConfiguration, ComponentConfigurationCompatibilityVersion } from "../../../../../ontology/projects/ogentic-projects/generated/types.ts";
import type { PlatformConfigurationSchema } from "./verified-configurations.ts";

export const platformRoutes = [
  "__root__",
  "/",
  "/projects",
  "/projects/",
  "/projects/sign-in",
  "/projects/$projectSlug/ontology",
  "/projects/$projectSlug/components",
  "/ide",
  "/design-system",
] as const;

export const platformRendererSlots = {
  "root-document": { content: "one" },
  "route-outlet": {},
  "homepage-page": { header: "one", content: "many", footer: "one" },
  navbar: {},
  "homepage-hero": { graph: "one" },
  "homepage-graph": { api: "one", resources: "one" },
  "api-connections": {},
  "supabase-resources": {},
  "homepage-features": {},
  "homepage-stories": {},
  "homepage-demo": {},
  footer: {},
  "projects-layout": { content: "one" },
  "projects-page": { content: "one" },
  "project-list": {},
  "sign-in-page": { content: "one" },
  "sign-in-form": {},
  "project-workspace": { toolbar: "one", content: "one" },
  "project-toolbar": {},
  "ontology-editor": {},
  "component-editor": {},
  "ide-page": { header: "one", content: "many" },
  "ide-header": {},
  "ide-intro": {},
  "ide-workbench": {},
  "design-system-catalog": {},
} as const;

export type PlatformRoute = typeof platformRoutes[number];
export type PlatformRenderer = keyof typeof platformRendererSlots;

export type PublishedPlatformAction = { targetNodeId: string; operationId: string };
export type PlatformComponentConfiguration = VerifiedEntity<ComponentConfiguration, ComponentConfigurationCompatibilityVersion,
  "68ba61195e41f779a7e9ef5ed8f2cf899c53aa6b93f877d90416bcb5893f1a48">;

export type PublishedPlatformNode = {
  renderer: PlatformRenderer;
  configurationSchemaId: PlatformConfigurationSchema;
  props?: Readonly<PlatformComponentConfiguration>;
  slots: Readonly<Record<string, string | readonly string[]>>;
  actions?: Readonly<Record<string, PublishedPlatformAction>>;
};

export type PublishedPlatform = {
  revisionId: string;
  routes: Readonly<Record<string, string>>;
  nodes: Readonly<Record<string, PublishedPlatformNode>>;
};
