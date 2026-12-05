import { equals } from "@bufbuild/protobuf";
import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import type { ValidateFunction } from "ajv";
import {
  CapabilityDirection,
  CapabilitySchema,
  ComponentLayer,
  HttpProfile,
  PortSchema,
  TableOperation,
} from "../generated/ogentic/harness/v1/graph_pb.ts";
import type {
  Capability,
  ComponentType,
  ComponentTypeRef,
  Node,
  Port,
  ProjectGraph,
  SourceFile,
} from "../generated/ogentic/harness/v1/graph_pb.ts";
import { componentTypeDeclaresContract } from "./component-contract.ts";

export type OntologyProjectionEvidence = {
  path: string;
  ontologyDigest: string;
  projections: Readonly<Record<string, {
    projectionId: string;
    compatibilityVersion: string;
    schema: JsonObject;
  }>>;
};

export type HarnessGraphEvidence = {
  files: readonly string[];
  ontologyProjections: readonly OntologyProjectionEvidence[];
  plannedSourceFiles?: readonly string[];
};

export type HarnessGraphDiagnostic = { severity: "warning"; code: string; message: string; path: string };

export class GraphIssue extends Error {
  readonly code: string;
  readonly path: string;

  constructor(code: string, message: string, path: string) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

type RegistryContext = {
  nodes: ReadonlyMap<string, Node>;
  parents: ReadonlyMap<string, string>;
  deployments: ReadonlySet<string>;
  schemas: ReadonlyMap<string, ValidateFunction>;
};

const componentLayers = {
  frontend: ComponentLayer.FRONTEND,
  backend: ComponentLayer.BACKEND,
  database: ComponentLayer.DATABASE,
  infrastructure: ComponentLayer.INFRASTRUCTURE,
};

const profileProtocols = {
  [HttpProfile.AIP_REST]: "aip-rest-v1",
  [HttpProfile.SUPABASE_POSTGREST]: "supabase-postgrest-v1",
};

function componentLayer(node: Node) {
  const layer = node.layer.case;
  return layer && Object.hasOwn(componentLayers, layer)
    ? componentLayers[layer as keyof typeof componentLayers]
    : undefined;
}

function typeKey(type: Pick<ComponentTypeRef, "id" | "version">) {
  return `${type.id}@${type.version}`;
}

function index<T>(items: readonly T[], keyOf: (item: T) => string, kind: string, path: string) {
  const entries = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item);
    if (entries.has(key)) throw new GraphIssue("duplicate-reference", `Duplicate ${kind} "${key}"`, path);
    entries.set(key, item);
  }
  return entries;
}

function requireReference<T>(entries: ReadonlyMap<string, T>, id: string, kind: string, path: string): T {
  const value = entries.get(id);
  if (value === undefined) throw new GraphIssue("unknown-reference", `Unknown ${kind} "${id}"`, path);
  return value;
}

function validateCapabilityDeclarations(capabilities: readonly Capability[], inputs: readonly Port[], outputs: readonly Port[], path: string) {
  const byId = index(capabilities, (entry) => entry.id, "capability", path);
  index(capabilities.filter((entry) => entry.direction === CapabilityDirection.OFFER && entry.operationId),
    (entry) => entry.operationId!, "offered operation", path);
  for (const capability of capabilities) {
    if (capability.httpProfile !== undefined &&
        profileProtocols[capability.httpProfile as keyof typeof profileProtocols] !== capability.protocol) {
      throw new GraphIssue("invalid-http-profile", `Capability "${capability.id}" has an HTTP profile incompatible with its protocol`, path);
    }
    for (const [direction, portIds, ports] of [
      ["input", capability.inputPortIds, inputs],
      ["output", capability.outputPortIds, outputs],
    ] as const) {
      if (new Set(portIds).size !== portIds.length || portIds.some((id) => !ports.some((port) => port.id === id))) {
        throw new GraphIssue("invalid-capability-port", `Capability "${capability.id}" references a missing or duplicate ${direction} port`, path);
      }
    }
  }
  return byId;
}

function deriveDeclarations<T extends { id: string }>(declared: readonly T[], authored: readonly T[],
  equivalent: (declared: T, authored: T) => boolean, key: string, path: string) {
  if (authored.length) {
    const byId = index(authored, (entry) => entry.id, "instance declaration", path);
    if (byId.size !== declared.length || declared.some((entry) => {
      const instanceEntry = byId.get(entry.id);
      return !instanceEntry || !equivalent(entry, instanceEntry);
    })) {
      throw new GraphIssue("component-contract-mismatch", `Instance declarations differ from component type "${key}"`, path);
    }
  }
  return [...declared];
}

export function resolveComponentContracts(graph: ProjectGraph, schemas: RegistryContext["schemas"]) {
  const componentTypes = index<ComponentType>(graph.componentTypes, typeKey, "component type version", "componentTypes");
  for (const [key, type] of componentTypes) {
    for (const [field, ports] of [["inputPorts", type.inputPorts], ["outputPorts", type.outputPorts]] as const) {
      const path = `componentTypes.${key}.${field}`;
      for (const port of index(ports, (entry) => entry.id, "port", path).values()) {
        requireReference(schemas, port.schemaId, "data schema", `${path}.${port.id}`);
      }
    }
    validateCapabilityDeclarations(type.capabilities, type.inputPorts, type.outputPorts, `componentTypes.${key}.capabilities`);
  }

  const installedTypes = new Map<string, ComponentType>();
  for (const node of graph.nodes) {
    if (!node.componentType) continue;
    const path = `nodes.${node.id}`;
    const key = typeKey(node.componentType);
    const type = requireReference(componentTypes, key, "component type version", path);
    if (componentLayer(node) !== type.layer) {
      throw new GraphIssue("component-layer-mismatch", `Node "${node.id}" is assigned a component type from another layer`, path);
    }
    installedTypes.set(node.id, type);
    if (componentTypeDeclaresContract(type)) {
      node.inputs = deriveDeclarations(type.inputPorts, node.inputs, (a, b) => equals(PortSchema, a, b), key, `${path}.inputs`);
      node.outputs = deriveDeclarations(type.outputPorts, node.outputs, (a, b) => equals(PortSchema, a, b), key, `${path}.outputs`);
      node.capabilities = deriveDeclarations(type.capabilities, node.capabilities, (a, b) => equals(CapabilitySchema, a, b), key, `${path}.capabilities`);
    }
  }
  return { componentTypes, installedTypes };
}

export function isRepositorySourcePath(path: string) {
  return path.length <= 400 && path.split("/").every((part) =>
    part.length > 0 && !/[^a-zA-Z0-9_$.-]/.test(part) && ![".", "..", ".git"].includes(part.toLowerCase()));
}

function validateSource(file: SourceFile | undefined, files: ReadonlySet<string> | undefined, path: string,
  pending: ReadonlySet<string>, diagnostics: HarnessGraphDiagnostic[]) {
  if (!file) {
    if (files) throw new GraphIssue("missing-source", "A published component requires a Git source file", path);
    return;
  }
  if (!isRepositorySourcePath(file.path)) {
    throw new GraphIssue("invalid-source-path", `Invalid Git source path "${file.path}"`, path);
  }
  if (file.lineEnd !== undefined && (file.lineStart === undefined || file.lineEnd < file.lineStart)) {
    throw new GraphIssue("invalid-source-lines", `Invalid source line range for "${file.path}"`, path);
  }
  if (files && !files.has(file.path)) {
    if (pending.has(file.path)) {
      diagnostics.push({
        severity: "warning",
        code: "planned-source",
        message: `Git source "${file.path}" must be included before the graph is published`,
        path,
      });
      return;
    }
    throw new GraphIssue("unverified-source", `Git source "${file.path}" was not verified at the pinned commit`, path);
  }
}

function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function validateProjections(graph: ProjectGraph, evidence: HarnessGraphEvidence) {
  const artifacts = index(evidence.ontologyProjections, (entry) => entry.path, "projection artifact", "evidence.ontologyProjections");
  for (const schema of graph.dataSchemas) {
    const reference = schema.ontologyProjection;
    if (!reference) continue;
    const path = `dataSchemas.${schema.id}.ontologyProjection`;
    const artifact = reference.artifactPath && artifacts.get(reference.artifactPath);
    const projection = artifact && Object.hasOwn(artifact.projections, reference.entityIri)
      ? artifact.projections[reference.entityIri]
      : undefined;
    if (!artifact || artifact.ontologyDigest !== reference.ontologyDigest || !projection ||
        projection.projectionId !== reference.projectionId ||
        projection.compatibilityVersion !== reference.compatibilityVersion) {
      throw new GraphIssue("unverified-ontology", `Ontology projection for "${schema.id}" is unavailable at the pinned revision`, path);
    }
    if (!schema.jsonSchema || canonicalJson(projection.schema) !== canonicalJson(schema.jsonSchema)) {
      throw new GraphIssue("projection-drift", `Data schema "${schema.id}" differs from its verified ontology projection`, path);
    }
  }
}

function validateTables(graph: ProjectGraph, { nodes, parents, deployments, schemas }: RegistryContext) {
  const tables = index(graph.tables, (table) => table.id, "table", "tables");
  index(graph.tables, (table) => JSON.stringify([table.databaseNodeId, table.schema, table.name]), "qualified table", "tables");
  for (const table of tables.values()) {
    const path = `tables.${table.id}`;
    const database = requireReference(nodes, table.databaseNodeId, "database node", path);
    if (database.layer.case !== "database") {
      throw new GraphIssue("invalid-table-owner", `Table "${table.id}" requires an owning database node`, path);
    }
    requireReference(schemas, table.rowSchemaId, "table row schema", path);
  }
  for (const node of nodes.values()) {
    const path = `nodes.${node.id}.tableUses`;
    for (const tableUse of index(node.tableUses, (entry) => entry.tableId, "table use", path).values()) {
      const table = requireReference(tables, tableUse.tableId, "table", path);
      const owner = parents.get(table.databaseNodeId);
      const nodeParent = parents.get(node.id);
      const sameScope = node.layer.case === "infrastructure"
        ? deployments.has(`${owner}:${nodeParent}`)
        : owner === nodeParent;
      if (!componentLayer(node) || !sameScope) {
        throw new GraphIssue("out-of-scope-table", `Node "${node.id}" cannot access table "${table.id}" outside its application or deployed environment`, path);
      }
      if (tableUse.operations.includes(TableOperation.MANAGE) && node.id !== table.databaseNodeId) {
        throw new GraphIssue("invalid-table-operation", `Only the owning database node can manage table "${table.id}"`, path);
      }
    }
  }
}

function validateCapabilities(graph: ProjectGraph, { nodes, parents, deployments }: RegistryContext, published: boolean) {
  const capabilities = new Map<string, Map<string, Capability>>();
  const bindings = new Set<string>();
  const environments = Array.from(nodes.values()).filter((node) => node.layer.case === "environment");
  function eligible(node: Node, environmentId: string) {
    const parentId = parents.get(node.id);
    return node.layer.case === "infrastructure" ? parentId === environmentId : deployments.has(`${parentId}:${environmentId}`);
  }

  for (const node of nodes.values()) {
    const path = `nodes.${node.id}.capabilities`;
    if (node.capabilities.length && !componentLayer(node)) {
      throw new GraphIssue("invalid-capability-owner", `Node "${node.id}" cannot declare component capabilities`, path);
    }
    capabilities.set(node.id, validateCapabilityDeclarations(node.capabilities, node.inputs, node.outputs, path));
  }

  function matchesPorts(from: Node, outputIds: readonly string[], to: Node, inputIds: readonly string[]) {
    return outputIds.length === inputIds.length && outputIds.every((id, offset) =>
      from.outputs.find((port) => port.id === id)?.schemaId === to.inputs.find((port) => port.id === inputIds[offset])?.schemaId);
  }

  function compatible(source: Node, requirement: Capability, target: Node, offer: Capability, environmentId: string) {
    return source.id !== target.id && eligible(source, environmentId) && eligible(target, environmentId) &&
      requirement.direction === CapabilityDirection.REQUIRE && offer.direction === CapabilityDirection.OFFER &&
      requirement.contractId === offer.contractId && requirement.contractVersion === offer.contractVersion &&
      requirement.protocol === offer.protocol && requirement.httpProfile === offer.httpProfile &&
      matchesPorts(source, requirement.outputPortIds, target, offer.inputPortIds) &&
      matchesPorts(target, offer.outputPortIds, source, requirement.inputPortIds);
  }

  for (const relationship of graph.relationships) {
    if (relationship.kind.case !== "bindsCapability") continue;
    const { requirementId, offerId, environmentId } = relationship.kind.value;
    const path = `relationships.${relationship.id}.bindsCapability`;
    const source = requireReference(nodes, relationship.sourceId, "consumer node", path);
    const target = requireReference(nodes, relationship.targetId, "provider node", path);
    const environment = requireReference(nodes, environmentId, "target environment", path);
    const requirement = requireReference(capabilities.get(source.id)!, requirementId, "required capability", path);
    const offer = requireReference(capabilities.get(target.id)!, offerId, "offered capability", path);
    if (environment.layer.case !== "environment" || !compatible(source, requirement, target, offer, environmentId)) {
      throw new GraphIssue("incompatible-capability", `Binding "${relationship.id}" has an incompatible capability, protocol, port schema, or environment`, path);
    }
    const key = `${source.id}:${requirementId}:${environmentId}`;
    if (bindings.has(key)) {
      throw new GraphIssue("duplicate-binding", `Requirement "${requirementId}" on "${source.id}" already has a binding in "${environmentId}"`, path);
    }
    bindings.add(key);
  }

  if (published) {
    for (const node of nodes.values()) {
      for (const requirement of node.capabilities.filter((entry) => entry.direction === CapabilityDirection.REQUIRE)) {
        const targets = environments.filter((environment) => eligible(node, environment.id));
        if (targets.length === 0 || targets.some((environment) => !bindings.has(`${node.id}:${requirement.id}:${environment.id}`))) {
          throw new GraphIssue("unbound-capability", `Requirement "${requirement.id}" on "${node.id}" lacks a binding in a target environment`, `nodes.${node.id}.capabilities`);
        }
      }
    }
  }

  return (nodeId: string, requirementId: string, environmentId: string) => {
    const path = `nodes.${nodeId}.capabilities`;
    const node = requireReference(nodes, nodeId, "consumer node", path);
    const requirement = requireReference(capabilities.get(nodeId)!, requirementId, "required capability", path);
    if (requireReference(nodes, environmentId, "target environment", path).layer.case !== "environment") {
      throw new GraphIssue("invalid-environment", `Node "${environmentId}" is not an environment`, path);
    }
    return Array.from(nodes.values()).flatMap((target) => target.capabilities
      .filter((offer) => compatible(node, requirement, target, offer, environmentId))
      .map((offer) => ({ nodeId: target.id, offerId: offer.id })));
  };
}

export function validateRegistry(graph: ProjectGraph, context: RegistryContext,
  { componentTypes, installedTypes }: ReturnType<typeof resolveComponentContracts>, evidence?: HarnessGraphEvidence) {
  const { nodes, parents, schemas } = context;
  const files = evidence && new Set(evidence.files);
  const pending = new Set(evidence?.plannedSourceFiles);
  const diagnostics: HarnessGraphDiagnostic[] = [];
  if (evidence && !graph.gitRevision) {
    throw new GraphIssue("missing-git-revision", "A verified graph requires a pinned Git repository and commit", "gitRevision");
  }
  if (evidence) validateProjections(graph, evidence);
  const typeIds = new Set(graph.componentTypes.map((type) => type.id));
  for (const [key, type] of componentTypes) {
    const path = `componentTypes.${key}`;
    validateSource(type.sourceFile, files, `${path}.sourceFile`, pending, diagnostics);
    if (type.configurationSchemaId) requireReference(schemas, type.configurationSchemaId, "configuration schema", path);
    if ((type.rendererId || type.slots.length || type.actions.length) && type.layer !== ComponentLayer.FRONTEND) {
      throw new GraphIssue("invalid-renderer", `Component type "${key}" is not a frontend type`, path);
    }
    if ((type.slots.length || type.actions.length) && !type.rendererId) {
      throw new GraphIssue("missing-renderer", `Component type "${key}" needs a renderer for its slots or actions`, path);
    }
    for (const slot of index(type.slots, (entry) => entry.id, "slot", path).values()) {
      if ((slot.maxChildren !== undefined && slot.minChildren > slot.maxChildren) ||
          new Set(slot.allowedTypeIds).size !== slot.allowedTypeIds.length ||
          slot.allowedTypeIds.some((id) => !typeIds.has(id))) {
        throw new GraphIssue("invalid-slot", `Component type "${key}" has an invalid slot "${slot.id}"`, path);
      }
    }
    index(type.actions, (entry) => entry.id, "UI action", path);
  }

  for (const node of nodes.values()) {
    const path = `nodes.${node.id}`;
    const layer = componentLayer(node);
    validateSource(node.sourceFile, layer || node.sourceFile ? files : undefined, `${path}.sourceFile`, pending, diagnostics);
    const type = installedTypes.get(node.id);
    if (!type) {
      if (node.configuration || node.actionBindings.length || (evidence && layer)) {
        throw new GraphIssue("missing-component-type", `Node "${node.id}" requires a versioned component type`, path);
      }
      continue;
    }
    const hasConfiguration = node.configuration && Object.keys(node.configuration).length > 0;
    if (type.configurationSchemaId) {
      const validate = requireReference(schemas, type.configurationSchemaId, "configuration schema", path);
      if (!validate(node.configuration ?? {})) {
        throw new GraphIssue("invalid-configuration", `Configuration on "${node.id}" does not match schema "${type.configurationSchemaId}"`, `${path}.configuration`);
      }
    } else if (hasConfiguration) {
      throw new GraphIssue("untyped-configuration", `Node "${node.id}" provides configuration without a component schema`, path);
    }
  }

  validateTables(graph, context);
  const eligibleOffers = validateCapabilities(graph, context, evidence !== undefined);
  validateUi(graph, nodes, parents, installedTypes, evidence !== undefined);
  return { eligibleOffers, diagnostics };
}

function validateUi(graph: ProjectGraph, nodes: ReadonlyMap<string, Node>, owners: ReadonlyMap<string, string>,
  installedTypes: ReadonlyMap<string, ComponentType>, published: boolean) {
  const parents = new Map<string, string>();
  const slots = new Map<string, Set<number>>();
  const roots = new Set<string>();
  function renderer(id: string, path: string) {
    const type = requireReference(installedTypes, id, "UI component", path);
    if (!type.rendererId) throw new GraphIssue("missing-renderer", `UI component "${id}" has no renderer`, path);
    return type;
  }

  for (const placement of graph.uiPlacements) {
    const { parentNodeId: parent, slotId, childNodeId: child, position } = placement;
    const path = `uiPlacements.${child}`;
    const parentType = renderer(parent, path);
    const childType = renderer(child, path);
    const slot = parentType.slots.find((entry) => entry.id === slotId);
    if (!slot || (slot.allowedTypeIds.length && !slot.allowedTypeIds.includes(childType.id))) {
      throw new GraphIssue("wrong-ui-slot", `UI component "${child}" is incompatible with slot "${parent}.${slotId}"`, path);
    }
    if (owners.get(parent) !== owners.get(child) || parents.has(child)) {
      throw new GraphIssue("invalid-ui-parent", `UI component "${child}" needs one placement in its own application`, path);
    }
    parents.set(child, parent);
    const key = `${parent}:${slotId}`;
    const positions = slots.get(key) ?? new Set<number>();
    if (positions.has(position)) throw new GraphIssue("duplicate-ui-position", `Slot "${parent}.${slotId}" has duplicate child positions`, path);
    positions.add(position);
    slots.set(key, positions);
  }

  for (const [id, type] of installedTypes) {
    for (const slot of type.slots) {
      const count = slots.get(`${id}:${slot.id}`)?.size ?? 0;
      if (count < slot.minChildren || (slot.maxChildren !== undefined && count > slot.maxChildren)) {
        throw new GraphIssue("invalid-slot-count", `Slot "${id}.${slot.id}" has ${count} children outside its declared bounds`, `nodes.${id}`);
      }
    }
  }

  const inspected = new Set<string>();
  for (const id of parents.keys()) {
    const lineage = new Set<string>();
    let ancestor: string | undefined = id;
    while (ancestor !== undefined && !inspected.has(ancestor)) {
      if (lineage.has(ancestor)) throw new GraphIssue("ui-placement-cycle", `UI placement cycle contains "${ancestor}"`, `uiPlacements.${id}`);
      lineage.add(ancestor);
      ancestor = parents.get(ancestor);
    }
    for (const entry of lineage) inspected.add(entry);
  }

  index(graph.uiRoutes, (route) => route.id, "UI route ID", "uiRoutes");
  for (const route of index(graph.uiRoutes, (entry) => entry.path, "UI route path", "uiRoutes").values()) {
    const path = `uiRoutes.${route.id}`;
    renderer(route.rootNodeId, path);
    const validPath = route.path === "__root__" || route.path === "/" ||
      (/^\//.test(route.path) && route.path.slice(1).replace(/\/$/, "").split("/")
        .every((segment) => /^(?:[a-z0-9-]+|\$[A-Za-z][A-Za-z0-9_]*)$/.exec(segment)?.[0] === segment));
    if (!validPath || parents.has(route.rootNodeId)) {
      throw new GraphIssue("invalid-ui-route", `UI route "${route.path}" needs a safe path and an unparented renderer root`, path);
    }
    roots.add(route.rootNodeId);
  }

  for (const [id, type] of installedTypes) {
    if (published && type.rendererId && !roots.has(id) && !parents.has(id)) {
      throw new GraphIssue("unmounted-ui-component", `UI component "${id}" needs a route or parent slot`, `nodes.${id}`);
    }
    const path = `nodes.${id}.actionBindings`;
    const node = requireReference(nodes, id, "UI action owner", path);
    const actions = index(type.actions, (action) => action.id, "UI action", path);
    const bindings = index(node.actionBindings, (binding) => binding.actionId, "UI action binding", path);
    if (published && type.actions.some((action) => !bindings.has(action.id))) {
      throw new GraphIssue("unbound-ui-action", `UI component "${id}" has an unbound action`, path);
    }
    for (const binding of bindings.values()) {
      const action = requireReference(actions, binding.actionId, "UI action", path);
      const target = requireReference(nodes, binding.targetNodeId, "UI action target", path);
      if (owners.get(id) !== owners.get(target.id) || target.layer.case !== "backend" ||
          !target.capabilities.some((capability) => capability.direction === CapabilityDirection.OFFER &&
            capability.operationId === binding.operationId && capability.contractId === action.operationContractId &&
            capability.contractVersion === action.operationContractVersion)) {
        throw new GraphIssue("invalid-ui-action", `Action "${binding.actionId}" on "${id}" requires a compatible backend operation in its application`, path);
      }
    }
  }
}
