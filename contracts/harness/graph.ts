import { create, fromBinary, fromJson, toBinary, toJson } from "@bufbuild/protobuf";
import type { DescMessage, JsonValue, MessageShape } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import { createValidator } from "@bufbuild/protovalidate";
import Ajv2020 from "ajv/dist/2020.js";
import type { ValidateFunction } from "ajv";
import { Data, Effect } from "effect";
import { DataTransferSchema, ProjectGraphSchema } from "../generated/ogentic/harness/v1/graph_pb.ts";
import type { Node, Port, ProjectGraph } from "../generated/ogentic/harness/v1/graph_pb.ts";

export class HarnessGraphError extends Data.TaggedError("HarnessGraphError")<{
  message: string;
  cause?: unknown;
}> {}

type Layer = NonNullable<Node["layer"]["case"]>;
type Flow = { schemaId: string; nodeId: string; portId: string };

const containedBy: Record<Exclude<Layer, "project">, Layer> = {
  environment: "project",
  application: "project",
  frontend: "application",
  backend: "application",
  database: "application",
  infrastructure: "environment",
};

const flowTargets: Partial<Record<Layer, readonly Layer[]>> = {
  frontend: ["backend"],
  backend: ["frontend", "backend", "database", "infrastructure"],
  database: ["backend"],
  infrastructure: ["backend"],
};

const validator = createValidator();

function checked<A>(run: () => A) {
  return Effect.try({
    try: run,
    catch: (cause) => new HarnessGraphError({
      message: cause instanceof Error ? cause.message : String(cause),
      cause,
    }),
  });
}

function validateMessage<T extends DescMessage>(schema: T, message: MessageShape<T>) {
  const result = validator.validate(schema, message);
  if (result.kind !== "valid") throw result.error;
}

function uniqueIndex<T extends { id: string }>(items: readonly T[], kind: string) {
  const index = new Map<string, T>();
  for (const item of items) {
    if (index.has(item.id)) throw new Error(`Duplicate ${kind} "${item.id}"`);
    index.set(item.id, item);
  }
  return index;
}

function requireEntry<T>(index: ReadonlyMap<string, T>, id: string, kind: string) {
  const entry = index.get(id);
  if (entry === undefined) throw new Error(`Unknown ${kind} "${id}"`);
  return entry;
}

function compileGraph(graph: ProjectGraph) {
  validateMessage(ProjectGraphSchema, graph);
  const nodes = uniqueIndex(graph.nodes, "node");
  const relations = uniqueIndex(graph.relationships, "relationship");
  const dataSchemas = uniqueIndex(graph.dataSchemas, "data schema");
  const projects = graph.nodes.filter((node) => node.layer.case === "project");
  if (projects.length !== 1) throw new Error("A graph must contain exactly one project");
  const projectId = projects[0].id;

  const ajv = new Ajv2020({ addUsedSchema: false, ownProperties: true });
  const schemas = new Map<string, ValidateFunction>();
  for (const [id, schema] of dataSchemas) {
    if (!schema.jsonSchema) throw new Error(`Missing JSON Schema "${id}"`);
    try {
      const validate = ajv.compile(schema.jsonSchema);
      if ("$async" in validate) throw new Error("Port schemas must validate synchronously");
      schemas.set(id, validate);
    } catch (cause) {
      throw new Error(`Invalid JSON Schema "${id}": ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    }
  }

  const ports = new Map<string, { inputs: Map<string, Port>; outputs: Map<string, Port> }>();
  for (const node of nodes.values()) {
    const layer = node.layer.case;
    if ((!layer || !flowTargets[layer]) && (node.inputs.length || node.outputs.length)) {
      throw new Error(`Node "${node.id}" cannot declare data ports`);
    }
    for (const port of [...node.inputs, ...node.outputs]) requireEntry(schemas, port.schemaId, "data schema");
    ports.set(node.id, {
      inputs: uniqueIndex(node.inputs, `input port on "${node.id}"`),
      outputs: uniqueIndex(node.outputs, `output port on "${node.id}"`),
    });
  }

  const parents = new Map<string, string>();
  const deployments = new Set<string>();
  for (const relationship of relations.values()) {
    const source = requireEntry(nodes, relationship.sourceId, "source node");
    const target = requireEntry(nodes, relationship.targetId, "target node");
    if (source.id === target.id) throw new Error(`Relationship "${relationship.id}" connects a node to itself`);
    if (relationship.kind.case === "contains") {
      const childLayer = target.layer.case;
      if (!childLayer || childLayer === "project" || containedBy[childLayer] !== source.layer.case) {
        throw new Error(`Relationship "${relationship.id}" connects incompatible containment layers`);
      }
      if (parents.has(target.id)) throw new Error(`Node "${target.id}" has more than one parent`);
      parents.set(target.id, source.id);
    }
    if (relationship.kind.case === "deploysTo") {
      if (source.layer.case !== "application" || target.layer.case !== "environment") {
        throw new Error(`Relationship "${relationship.id}" must deploy an application to an environment`);
      }
      const deployment = `${source.id}:${target.id}`;
      if (deployments.has(deployment)) throw new Error(`Duplicate deployment from "${source.id}" to "${target.id}"`);
      deployments.add(deployment);
    }
  }
  for (const node of nodes.values()) {
    if (node.id !== projectId && !parents.has(node.id)) throw new Error(`Node "${node.id}" needs a parent`);
  }

  const flows = new Map<string, Flow>();
  const connectedInputs = new Set<string>();
  for (const relationship of relations.values()) {
    if (relationship.kind.case !== "dataFlow") continue;
    const source = requireEntry(nodes, relationship.sourceId, "source node");
    const target = requireEntry(nodes, relationship.targetId, "target node");
    const from = source.layer.case;
    const to = target.layer.case;
    if (!from || !to || !flowTargets[from]?.includes(to)) {
      throw new Error(`Relationship "${relationship.id}" connects incompatible data flow layers`);
    }

    const sourceParent = requireEntry(parents, source.id, "parent of node");
    const targetParent = requireEntry(parents, target.id, "parent of node");
    if (from === "infrastructure" || to === "infrastructure") {
      const deployment = from === "infrastructure" ? `${targetParent}:${sourceParent}` : `${sourceParent}:${targetParent}`;
      if (!deployments.has(deployment)) throw new Error(`Relationship "${relationship.id}" requires a deployment to the infrastructure environment`);
    } else if (sourceParent !== targetParent && (from !== "backend" || to !== "backend")) {
      throw new Error(`Relationship "${relationship.id}" crosses applications without connecting two backends`);
    }

    const { outputPort, inputPort } = relationship.kind.value;
    const output = requireEntry(requireEntry(ports, source.id, "ports on node").outputs, outputPort, `output port on "${source.id}"`);
    const input = requireEntry(requireEntry(ports, target.id, "ports on node").inputs, inputPort, `input port on "${target.id}"`);
    if (output.schemaId !== input.schemaId) throw new Error(`Relationship "${relationship.id}" connects ports with different data schemas`);
    const inputKey = `${target.id}:${input.id}`;
    if (connectedInputs.has(inputKey)) throw new Error(`Input port "${inputKey}" has more than one producer`);
    connectedInputs.add(inputKey);
    flows.set(relationship.id, { schemaId: input.schemaId, nodeId: target.id, portId: input.id });
  }

  function validatePayload(schemaId: string, payload: JsonValue) {
    const validate = requireEntry(schemas, schemaId, "data schema");
    if (!validate(payload)) throw new Error(`Payload does not match "${schemaId}": ${ajv.errorsText(validate.errors)}`);
  }

  return {
    toBinary: () => toBinary(ProjectGraphSchema, graph),
    encodeTransfer(relationshipId: string, payload: JsonValue) {
      return checked(() => {
        const { schemaId } = requireEntry(flows, relationshipId, "data flow");
        const value = fromJson(ValueSchema, payload);
        validatePayload(schemaId, toJson(ValueSchema, value));
        return toBinary(DataTransferSchema, create(DataTransferSchema, {
          projectId, relationshipId, schemaId, payload: value,
        }));
      });
    },
    decodeTransfer(bytes: Uint8Array) {
      return checked(() => {
        const transfer = fromBinary(DataTransferSchema, bytes);
        validateMessage(DataTransferSchema, transfer);
        if (transfer.projectId !== projectId) throw new Error(`Transfer belongs to project "${transfer.projectId}"`);
        const flow = requireEntry(flows, transfer.relationshipId, "data flow");
        if (transfer.schemaId !== flow.schemaId || !transfer.payload) {
          throw new Error(`Transfer does not match the schema on "${transfer.relationshipId}"`);
        }
        const payload = toJson(ValueSchema, transfer.payload);
        validatePayload(flow.schemaId, payload);
        return { ...flow, payload };
      });
    },
  };
}

export function compileHarnessGraph(input: JsonValue) {
  return checked(() => compileGraph(fromJson(ProjectGraphSchema, input)));
}

export function readHarnessGraph(input: Uint8Array) {
  return checked(() => compileGraph(fromBinary(ProjectGraphSchema, input)));
}
