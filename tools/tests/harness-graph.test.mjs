import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { create, fromBinary, fromJson, toBinary } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import { Effect } from "effect";
import { DataTransferSchema, ProjectGraphSchema } from "../../contracts/generated/ogentic/harness/v1/graph_pb.ts";
import { compileHarnessGraph, readHarnessGraph } from "../../contracts/harness/graph.ts";

const example = JSON.parse(readFileSync(new URL("../../apps/ogentic/web/harness-graph.json", import.meta.url)));
const payload = {
  headline: "See how your app fits together",
  product_summary: "Map your application",
  audience_summary: "Built for application teams",
  cta_label: null,
  cta_url: null,
};

const run = Effect.runSync;
function rejects(effect, message) {
  const result = run(Effect.either(effect));
  assert.equal(result._tag, "Left");
  assert.equal(result.left._tag, "HarnessGraphError");
  assert.match(result.left.message, message);
}

test("an authored graph round-trips and routes protobuf payloads to the consumer port", () => {
  const authored = run(compileHarnessGraph(example));
  const receiving = run(readHarnessGraph(authored.toBinary()));
  const transfer = run(authored.encodeTransfer("reader-to-homepage", payload));
  assert.deepEqual(run(receiving.decodeTransfer(transfer)), {
    nodeId: "homepage",
    portId: "content",
    schemaId: "homepage-copy-v1",
    payload,
  });
});

test("Protovalidate rejects invalid node fields and missing layer data after decoding", () => {
  const invalid = structuredClone(example);
  invalid.nodes[0].project.objective = " ";
  const wire = toBinary(ProjectGraphSchema, fromJson(ProjectGraphSchema, invalid));
  rejects(readHarnessGraph(wire), /objective/);

  const noLayer = structuredClone(example);
  delete noLayer.nodes[1].environment;
  rejects(compileHarnessGraph(noLayer), /layer/);
});

test("containment requires one project root and one correctly typed parent per node", () => {
  const unparented = structuredClone(example);
  unparented.relationships = unparented.relationships.filter(({ id }) => id !== "website-db");
  rejects(compileHarnessGraph(unparented), /content-db.*needs a parent/);

  const wrongLayer = structuredClone(example);
  wrongLayer.relationships.find(({ id }) => id === "website-db").sourceId = "homepage";
  rejects(compileHarnessGraph(wrongLayer), /incompatible containment layers/);

  const extraProject = structuredClone(example);
  extraProject.nodes.push({ ...extraProject.nodes[0], id: "another" });
  rejects(compileHarnessGraph(extraProject), /exactly one project/);
});

test("data flows require recognized producer outputs and identical schema versions", () => {
  const noOutput = structuredClone(example);
  noOutput.relationships.find(({ id }) => id === "reader-to-homepage").dataFlow.outputPort = "missing";
  rejects(compileHarnessGraph(noOutput), /Unknown output port/);

  const mismatch = structuredClone(example);
  mismatch.dataSchemas.push({ ...mismatch.dataSchemas[0], id: "homepage-copy-v2" });
  mismatch.nodes.find(({ id }) => id === "homepage").inputs[0].schemaId = "homepage-copy-v2";
  rejects(compileHarnessGraph(mismatch), /different data schemas/);
});

test("graph compilation rejects asynchronous port validation", () => {
  const graph = structuredClone(example);
  graph.dataSchemas[0].jsonSchema.$async = true;
  rejects(compileHarnessGraph(graph), /Port schemas must validate synchronously/);
});

test("a consumer input can have one producer while an output can feed multiple inputs", () => {
  const graph = structuredClone(example);
  const flow = graph.relationships.find(({ id }) => id === "reader-to-homepage");
  const frontend = graph.nodes.find(({ id }) => id === "homepage");
  frontend.inputs.push({ id: "preview-copy", schemaId: "homepage-copy-v1" });
  graph.relationships.push({ ...flow, id: "reader-to-preview", dataFlow: { ...flow.dataFlow, inputPort: "preview-copy" } });
  run(compileHarnessGraph(graph));

  graph.relationships.push({ ...flow, id: "duplicate-flow" });
  rejects(compileHarnessGraph(graph), /more than one producer/);
});

test("infrastructure data flows require a deployment to the infrastructure environment", () => {
  const graph = structuredClone(example);
  graph.nodes.find(({ id }) => id === "hosting").inputs = [{ id: "content", schemaId: "homepage-copy-v1" }];
  graph.relationships.unshift({
    id: "reader-to-hosting",
    sourceId: "data-reader",
    targetId: "hosting",
    dataFlow: { outputPort: "content", inputPort: "content" },
  });
  run(compileHarnessGraph(graph));
  graph.relationships = graph.relationships.filter(({ id }) => id !== "website-preview");
  rejects(compileHarnessGraph(graph), /requires a deployment/);
});

test("the sender and receiver validate payloads and bind them to a project and flow", () => {
  const graph = run(compileHarnessGraph(example));
  rejects(graph.encodeTransfer("reader-to-homepage", { ...payload, headline: 1 }), /Payload does not match/);
  rejects(graph.encodeTransfer("website-homepage", payload), /Unknown data flow/);

  const validBytes = run(graph.encodeTransfer("reader-to-homepage", payload));
  const decoded = fromBinary(DataTransferSchema, validBytes);
  const forged = (change) => toBinary(DataTransferSchema, create(DataTransferSchema, { ...decoded, ...change }));
  rejects(graph.decodeTransfer(forged({ projectId: "other" })), /belongs to project/);
  rejects(graph.decodeTransfer(forged({ schemaId: "homepage-copy-v2" })), /does not match the schema/);
  rejects(graph.decodeTransfer(forged({ payload: fromJson(ValueSchema, {}) })), /Payload does not match/);
});
