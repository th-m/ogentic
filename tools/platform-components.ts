import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type { JsonValue } from "@bufbuild/protobuf";
import { Effect, Either } from "effect";
import { compileHarnessGraph } from "../contracts/harness/graph.ts";
import { platformRendererSlots, platformRoutes } from "../apps/ogentic/web/src/platform/components.ts";
import { appSpec, homepageTables } from "../apps/ogentic/web/app-spec.ts";
import { aipOperations } from "../contracts/domains/projects/aip.ts";
import { decodePlatformConfiguration, platformConfigurationSchemas, type PlatformConfigurationSchema } from "../apps/ogentic/web/src/platform/verified-configurations.ts";
import type { ComponentConfiguration } from "../ontology/projects/ogentic-projects/generated/types.ts";
import type { HomepageGraph } from "../contracts/domains/projects/graph.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const application = "apps/ogentic/web";
const graphPath = "harness/projects/ogentic-homepage/graph.json";
const artifactPath = `${application}/platform-components.generated.json`;
const adaptersPath = `${application}/platform-adapters.generated.json`;

type Source = { path: string };
type ComponentRef = { id: string; version: string };
type Definition = ComponentRef & { rendererId?: string; sourceFile: Source; configurationSchemaId: string };
type Action = { targetNodeId: string; operationId: string };
type Port = { id: string; schemaId: string };
type Capability = {
  id: string;
  direction: string;
  httpProfile?: string;
  operationId?: string;
  inputPortIds?: string[];
  outputPortIds?: string[];
};
type Instance = {
  id: string;
  name: string;
  componentType?: ComponentRef;
  sourceFile?: Source;
  configuration?: Record<string, JsonValue>;
  actionBindings?: (Action & { actionId: string })[];
  inputs?: Port[];
  outputs?: Port[];
  capabilities?: Capability[];
};
type OntologyProjection = {
  entityIri: string;
  ontologyDigest: string;
  compatibilityVersion: string;
  projectionId: string;
  artifactPath: string;
};
type Schema = { id: string; jsonSchema: JsonValue; ontologyProjection: OntologyProjection };
type Graph = {
  nodes: Instance[];
  relationships: {
    sourceId: string;
    targetId: string;
    deploysTo?: Record<string, never>;
    bindsCapability?: { requirementId: string; offerId: string; environmentId: string };
  }[];
  componentTypes: Definition[];
  dataSchemas: Schema[];
  tables: { schema: string; name: string }[];
  uiRoutes: { path: string; rootNodeId: string }[];
  uiPlacements: { parentNodeId: string; slotId: string; childNodeId: string; position?: number }[];
};
type ProjectionArtifact = {
  ontologyDigest: string;
  projections: Record<string, Omit<OntologyProjection, "entityIri" | "ontologyDigest" | "artifactPath"> & { schema: JsonValue }>;
};

function read(path: string) {
  return readFileSync(resolve(root, path), "utf8");
}

function verifySource({ path }: Source) {
  if (!lstatSync(resolve(root, path), { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Platform component source is missing or is not a regular file: ${path}`);
  }
}

function verifySchemas(schemas: Schema[]) {
  const artifacts = readdirSync(resolve(root, "ontology/projects"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => `ontology/projects/${name}/generated/json-schemas.json`)
    .filter((path) => lstatSync(resolve(root, path), { throwIfNoEntry: false })?.isFile())
    .map((path) => [path, JSON.parse(read(path)) as ProjectionArtifact] as const);
  const byPath = new Map(artifacts);
  for (const schema of schemas) {
    const { entityIri, ontologyDigest, compatibilityVersion, projectionId, artifactPath } = schema.ontologyProjection;
    const artifact = byPath.get(artifactPath);
    const projection = artifact?.projections[entityIri];
    if (artifact?.ontologyDigest !== ontologyDigest || !projection || projection.compatibilityVersion !== compatibilityVersion ||
        projection.projectionId !== projectionId || !isDeepStrictEqual(projection.schema, schema.jsonSchema)) {
      throw new Error(`Stale verified ontology projection on platform schema ${schema.id}`);
    }
  }
}

function homepageGraph(commit: string): HomepageGraph {
  const components = new Map(graph.nodes.map((node) => [node.id, node]));
  const entry = (id: string, kind: string, summary: string, facts: Record<string, string>) => {
    const component = components.get(id);
    if (!component?.sourceFile) throw new Error(`Missing public graph source for ${id}`);
    const path = component.sourceFile.path.split("/").map(encodeURIComponent).join("/");
    return {
      kind, name: component.name, summary, facts,
      sources: [{ key: id, label: component.name, href: `https://github.com/th-m/ogentic/blob/${commit}/${path}` }],
    };
  };
  return {
    homepage: entry("homepage-page", "Frontend", "The homepage renders the project from the published component graph.", { Framework: "TanStack Start", Route: "/" }),
    "data-reader": entry("data-reader", "Backend", "The server-side reader loads published content from Supabase.", { Runtime: "TypeScript", Integration: "PostgREST" }),
    "database-schema": entry("platform-postgres", "Database", "The database stores homepage content and enforces published-read access.", { Engine: "PostgreSQL", Provider: "Supabase" }),
  };
}

const input = read(graphPath);
const document = JSON.parse(input);
const checked = Effect.runSync(Effect.either(compileHarnessGraph(document)));
if (Either.isLeft(checked)) throw checked.left;
const graph = checked.right.toJson() as unknown as Graph;
verifySchemas(graph.dataSchemas);

const instances = new Map(graph.nodes.filter(({ componentType }) => componentType).map((node) => [node.id, node]));
const tables = new Set(graph.tables.map(({ schema, name }) => `${schema}.${name}`));
for (const resource of appSpec.resources) {
  if (resource.kind === "supabase-table") {
    if (!tables.has(`${resource.schema}.${resource.name}`)) throw new Error(`Missing platform table binding for ${resource.id}`);
  } else if (!instances.has(resource.id)) {
    throw new Error(`Missing platform component for provider resource ${resource.id}`);
  }
}
for (const api of appSpec.apis) {
  if (!instances.has(api.id)) throw new Error(`Missing platform component for API ${api.id}`);
}
const digest = createHash("sha256").update(input).digest("hex");
const receiptPath = graphPath.replace(/graph\.json$/, "manifest.json");
if (lstatSync(resolve(root, receiptPath), { throwIfNoEntry: false })?.isFile()) {
  const receipt = JSON.parse(read(receiptPath));
  if (receipt.projectSlug !== "ogentic-homepage" || receipt.digest !== digest) {
    throw new Error(`The platform graph differs from its Git export manifest: ${receiptPath}`);
  }
}

const definitions = new Map(graph.componentTypes.map((definition) => {
  verifySource(definition.sourceFile);
  return [`${definition.id}@${definition.version}`, definition] as const;
}));
const nodes = new Map<string, {
  renderer: keyof typeof platformRendererSlots;
  configurationSchemaId: PlatformConfigurationSchema;
  props: ComponentConfiguration;
  slots: Record<string, string[]>;
  actions?: Record<string, Action>;
}>();
const configurations = new Map<string, { schema: PlatformConfigurationSchema; value: ComponentConfiguration }>();
const schemas = new Map(graph.dataSchemas.map((schema) => [schema.id, schema]));
const aipOperationIds = new Set<string>(Object.values(aipOperations).map((operation) => operation.id));
for (const instance of graph.nodes) {
  if (!instance.componentType) continue;
  if (!instance.sourceFile) throw new Error(`Missing source on platform component ${instance.id}`);
  verifySource(instance.sourceFile);
  const definition = definitions.get(`${instance.componentType.id}@${instance.componentType.version}`);
  if (!definition) throw new Error(`Missing definition for platform component ${instance.id}`);
  if (!Object.hasOwn(platformConfigurationSchemas, definition.configurationSchemaId)) {
    throw new Error(`Unknown configuration projection for platform component ${instance.id}`);
  }
  const configurationSchemaId = definition.configurationSchemaId as PlatformConfigurationSchema;
  if (schemas.get(configurationSchemaId)?.ontologyProjection.entityIri !== platformConfigurationSchemas[configurationSchemaId].entityIri) {
    throw new Error(`Unreviewed configuration projection for platform component ${instance.id}`);
  }
  const props = decodePlatformConfiguration(configurationSchemaId, instance.configuration);
  configurations.set(instance.id, { schema: configurationSchemaId, value: props });
  for (const capability of instance.capabilities ?? []) {
    if (capability.direction === "CAPABILITY_DIRECTION_OFFER" && capability.httpProfile === "HTTP_PROFILE_AIP_REST" &&
        !aipOperationIds.has(capability.operationId ?? "")) {
      throw new Error(`Unknown AIP operation ${capability.operationId ?? "(missing)"} on ${instance.id}`);
    }
  }
  if (definition.rendererId) {
    if (!Object.hasOwn(platformRendererSlots, definition.rendererId)) {
      throw new Error(`Unregistered platform renderer: ${definition.rendererId}`);
    }
    const renderer = definition.rendererId as keyof typeof platformRendererSlots;
    const actions = instance.actionBindings?.map(({ actionId, targetNodeId, operationId }) => [actionId, { targetNodeId, operationId }]);
    nodes.set(instance.id, {
      renderer, configurationSchemaId, props, slots: {},
      ...(actions?.length ? { actions: Object.fromEntries(actions) } : {}),
    });
  }
}

function componentConfiguration<Schema extends PlatformConfigurationSchema>(id: string, schema: Schema) {
  const configuration = configurations.get(id);
  if (configuration?.schema !== schema) throw new Error(`Missing ${schema} on ${id}`);
  return platformConfigurationSchemas[schema].decode(configuration.value) as ReturnType<(typeof platformConfigurationSchemas)[Schema]["decode"]>;
}

componentConfiguration("homepage-page", "homepage-page-config-v1");
componentConfiguration("ontology-editor", "ontology-editor-config-v1");
componentConfiguration("component-editor", "component-editor-config-v1");
const adapters = {
  homepageReader: componentConfiguration("data-reader", "homepage-reader-config-v1"),
  ontologyApi: componentConfiguration("ontology-api", "ontology-api-config-v1"),
  componentGraphApi: componentConfiguration("component-graph-api", "component-graph-api-config-v1"),
};
for (const id of [adapters.ontologyApi.database, adapters.ontologyApi.auth,
  adapters.ontologyApi.worker, adapters.componentGraphApi.verifier]) {
  if (instances.get(id)?.componentType?.id !== id) throw new Error(`Missing registered editor API dependency ${id}`);
}
const homepageProvider = appSpec.apis.find(({ id, kind }) => id === adapters.homepageReader.dataApiId && kind === "postgrest");
for (const tableId of Object.values(homepageTables)) {
  if (!homepageProvider?.tables.some((binding) => binding.tableId === tableId && binding.operations.includes("select"))) {
    throw new Error(`Homepage Data API ${adapters.homepageReader.dataApiId} requires a PostgREST SELECT binding for ${tableId}`);
  }
}

const environments = graph.relationships.filter(({ sourceId, deploysTo }) => sourceId === "ogentic-web" && deploysTo)
  .map(({ targetId }) => targetId);
const editorOperations = [
  { editor: "ontology-editor", api: "ontology-api", operations: [aipOperations.getOntology.id,
    aipOperations.updateOntologyDraft.id, aipOperations.verifyOntology.id, aipOperations.openOntologyPullRequest.id, aipOperations.getProjectOperation.id] },
  { editor: "component-editor", api: "component-graph-api", operations: [aipOperations.getComponentGraph.id,
    aipOperations.updateComponentGraphDraft.id, aipOperations.verifyComponentGraph.id, aipOperations.openComponentGraphPullRequest.id, aipOperations.getProjectOperation.id] },
] as const;
const editorProjections = [
  ["EditorReadRequest", "EditorResourceState"],
  ["EditorSaveRequest", "EditorDraftState"],
  ["EditorVerifyRequest", "EditorOperationState"],
  ["EditorOpenPullRequestRequest", "EditorOperationState"],
  ["EditorOperationReadRequest", "EditorOperationState"],
] as const;

function offeredProjection(nodeId: string, operationId: string, inputIri: string | undefined, outputIri: string, httpProfile: string) {
  const node = instances.get(nodeId);
  const operation = node?.capabilities?.find((capability) => capability.direction === "CAPABILITY_DIRECTION_OFFER" &&
    capability.operationId === operationId && capability.httpProfile === httpProfile);
  const [input] = operation?.inputPortIds ?? [];
  const [output] = operation?.outputPortIds ?? [];
  const schemaIri = (ports: Port[] | undefined, id: string | undefined) =>
    schemas.get(ports?.find((port) => port.id === id)?.schemaId ?? "")?.ontologyProjection.entityIri;
  if (!operation || schemaIri(node?.inputs, input) !== inputIri || schemaIri(node?.outputs, output) !== outputIri ||
      (operation.inputPortIds?.length ?? 0) !== (inputIri ? 1 : 0) || operation.outputPortIds?.length !== 1) {
    throw new Error(`Operation ${operationId} on ${nodeId} must use its verified request and response projections`);
  }
  return operation.id;
}

function operationBindings(consumer: string, provider: string, offerId: string) {
  if (!environments.length || environments.some((environmentId) => !graph.relationships.some(
    (relationship) => relationship.sourceId === consumer && relationship.targetId === provider &&
      relationship.bindsCapability?.environmentId === environmentId && relationship.bindsCapability.offerId === offerId,
  ))) {
    throw new Error(`Component ${consumer} requires a binding to ${provider}/${offerId} in every platform environment`);
  }
}

const projectIri = "https://ogentic.com/ontology/projects";
for (const { editor, api, operations } of editorOperations) {
  for (const [offset, operation] of operations.entries()) {
    const [request, response] = editorProjections[offset];
    const offer = offeredProjection(api, operation, `${projectIri}/${request}`, `${projectIri}/${response}`, "HTTP_PROFILE_AIP_REST");
    if (operation !== aipOperations.getProjectOperation.id) operationBindings(editor, api, offer);
  }
}
const homepageIri = "https://ogentic.com/ontology/homepage";
operationBindings("homepage-page", "homepage-api", offeredProjection(
  "homepage-api", aipOperations.getHomePage.id, undefined, `${homepageIri}/PublishedPage`, "HTTP_PROFILE_AIP_REST",
));
for (const [table, shape] of [["content", "HomepageContent"], ["metrics", "HomepageMetric"], ["testimonials", "HomepageTestimonial"]]) {
  const provider = adapters.homepageReader.dataApiId;
  operationBindings("data-reader", provider, offeredProjection(
    provider, `select-homepage-${table}`, undefined, `${homepageIri}/${shape}`, "HTTP_PROFILE_SUPABASE_POSTGREST",
  ));
}

for (const placement of [...graph.uiPlacements].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
  const parent = nodes.get(placement.parentNodeId);
  if (!parent || !nodes.has(placement.childNodeId)) {
    throw new Error(`Missing renderer for UI placement on ${placement.parentNodeId}/${placement.slotId}`);
  }
  (parent.slots[placement.slotId] ??= []).push(placement.childNodeId);
}

for (const [id, node] of nodes) {
  const slots: Readonly<Record<string, "one" | "many">> = platformRendererSlots[node.renderer];
  for (const [slot, cardinality] of Object.entries(slots)) {
    if (cardinality === "one" && node.slots[slot]?.length !== 1) {
      throw new Error(`Renderer ${node.renderer} on ${id} requires one child in ${slot}`);
    }
  }
  for (const slot of Object.keys(node.slots)) {
    if (!Object.hasOwn(slots, slot)) throw new Error(`Unknown renderer slot ${node.renderer}/${slot} on ${id}`);
  }
}

const routes = Object.fromEntries(graph.uiRoutes.map(({ path, rootNodeId }) => {
  if (!nodes.has(rootNodeId)) throw new Error(`Missing root renderer on ${path}`);
  return [path, rootNodeId];
}));
const homepageRoot = nodes.get(routes["/"]);
if (homepageRoot?.renderer !== "homepage-page" || homepageRoot.configurationSchemaId !== "homepage-page-config-v1") {
  throw new Error("The / route requires the configured homepage-page renderer");
}

const expectedRoutes = new Set<string>(platformRoutes);
const routeDirectory = `${application}/src/routes`;
for (const name of readdirSync(resolve(root, routeDirectory)).filter((file) => file.endsWith(".tsx"))) {
  const file = `${routeDirectory}/${name}`;
  const source = read(file);
  const route = file.endsWith("/__root.tsx") ? "__root__" : source.match(/createFileRoute\s*\(\s*["']([^"']+)/)?.[1];
  if (!route || !expectedRoutes.has(route)) throw new Error(`Missing platform route inventory for ${file}`);
}
if (!isDeepStrictEqual(Object.keys(routes).sort(), [...expectedRoutes].sort())) {
  throw new Error("Published route definitions must cover the full platform route inventory");
}

const releaseCommit = process.env.OGENTIC_PLATFORM_RELEASE_COMMIT;
if (releaseCommit !== undefined && !/^[0-9a-f]{40}$/.test(releaseCommit)) {
  throw new Error("Invalid platform release commit. Supply the full checked Git commit SHA.");
}
const artifact = JSON.stringify({
  revisionId: digest, routes, nodes: Object.fromEntries(nodes),
  ...(releaseCommit ? { publicHomepageGraph: homepageGraph(releaseCommit) } : {}),
}, null, 2) + "\n";
const adapterArtifact = JSON.stringify({ revisionId: digest, ...adapters }, null, 2) + "\n";
if (process.argv[2] === "--generate") {
  writeFileSync(resolve(root, artifactPath), artifact);
  writeFileSync(resolve(root, adaptersPath), adapterArtifact);
} else if ([[artifactPath, artifact], [adaptersPath, adapterArtifact]].every(([path, value]) =>
  lstatSync(resolve(root, path), { throwIfNoEntry: false })?.isFile() && read(path) === value)) {
  console.log(`Verified platform component projection ${digest}`);
} else {
  throw new Error("Platform component projection drift. Run npm run generate:platform-components.");
}
