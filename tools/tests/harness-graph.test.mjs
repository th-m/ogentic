import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { create, fromBinary, fromJson, toBinary } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import { Effect } from "effect";
import { DataTransferSchema, ProjectGraphSchema } from "../../contracts/generated/ogentic/harness/v1/graph_pb.ts";
import { compileHarnessGraph, readHarnessGraph, verifyPublishedHarnessGraph } from "../../contracts/harness/graph.ts";
import { readPublishedHarnessRelease } from "../../contracts/harness/release.ts";
import { validateApplicationGraph } from "../application-graph.ts";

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
  return result.left;
}

test("an authored graph round-trips and routes protobuf payloads to the consumer port", () => {
  const authored = run(compileHarnessGraph(example));
  assert.deepEqual(authored.toExportJson(), authored.toJson());
  const receiving = run(readHarnessGraph(authored.toBinary()));
  const transfer = run(authored.encodeTransfer("reader-to-homepage", payload));
  assert.deepEqual(run(receiving.decodeTransfer(transfer)), {
    nodeId: "homepage",
    portId: "content",
    schemaId: "homepage-copy-v1",
    payload,
  });
});

test("Gambit registration pins a preview graph and its validated command transfer", async () => {
  const raw = readFileSync(new URL("../../harness/projects/gambit/graph.json", import.meta.url));
  const digest = await validateApplicationGraph("gambit");
  assert.equal(digest, createHash("sha256").update(raw).digest("hex"));
  await assert.rejects(validateApplicationGraph("ogentic-homepage"), /Unregistered application graph/);
  await assert.rejects(validateApplicationGraph("../gambit"), /Invalid application slug/);

  const graph = run(compileHarnessGraph({ ...JSON.parse(raw.toString("utf8")), revisionId: digest }));
  const decoded = run(readHarnessGraph(graph.toBinary()));
  const command = { id: "vote-2", code: "Q2X9MT", revision: 7, type: "vote", vote: true };
  const send = (payload) => graph.encodeTransfer("gambit-web-to-game-api", payload, "preview");
  for (const payload of [
    { id: "create", type: "create" },
    { id: "join", type: "join", code: "Q2X9MT" },
    { id: "confirm", code: "Q2X9MT", revision: 3, type: "confirm", name: "Maya" },
    { id: "claim", code: "Q2X9MT", revision: 4, type: "approve", member: 3, reservation: 2 },
  ]) assert.deepEqual(run(decoded.decodeTransfer(run(send(payload)), "preview")).payload, payload);
  rejects(send({ id: "approve", type: "approve", code: "Q2X9MT", revision: 4 }), /does not match/);
  rejects(send({ id: "join", type: "join" }), /does not match/);
  const transfer = run(graph.encodeTransfer("gambit-web-to-game-api", command, "preview"));
  assert.deepEqual(run(decoded.decodeTransfer(transfer, "preview")), {
    schemaId: "game-command-v2", nodeId: "game-api", portId: "command", payload: command,
  });
  rejects(decoded.decodeTransfer(transfer, "production"), /known deployment environment/);
  rejects(graph.encodeTransfer("gambit-web-to-game-api", { ...command, revision: -1 }, "preview"), /does not match/);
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

function componentGraph() {
  const graph = structuredClone(example);
  graph.gitRevision = { repositoryId: "123", commitSha: "a".repeat(40) };
  graph.revisionId = "graph-one";
  const types = {
    frontend: { id: "page", layer: "COMPONENT_LAYER_FRONTEND", rendererId: "page", slots: [{ id: "main", maxChildren: 2 }] },
    backend: { id: "reader", layer: "COMPONENT_LAYER_BACKEND" },
    database: { id: "database", layer: "COMPONENT_LAYER_DATABASE" },
    infrastructure: { id: "host", layer: "COMPONENT_LAYER_INFRASTRUCTURE" },
  };
  graph.componentTypes = Object.values(types).map((type) => ({
    ...type, version: "v1", name: type.id, sourceFile: { path: `definitions/${type.id}.ts` },
  }));
  for (const node of graph.nodes) {
    const type = Object.entries(types).find(([key]) => node[key])?.[1];
    if (!type) continue;
    node.componentType = { id: type.id, version: "v1" };
    node.sourceFile = { path: `app/${node.id}.ts` };
  }
  graph.tables = [{ id: "homepage-table", databaseNodeId: "content-db", schema: "public", name: "homepage_content", rowSchemaId: "homepage-copy-v1" }];
  graph.nodes.find(({ id }) => id === "data-reader").tableUses = [{ tableId: "homepage-table", operations: ["TABLE_OPERATION_SELECT"] }];
  graph.uiRoutes = [{ id: "home", path: "/", rootNodeId: "homepage" }];
  const contract = { contractId: "page-host", contractVersion: "v1", protocol: "placement-v1" };
  graph.nodes.find(({ id }) => id === "homepage").capabilities = [{ ...contract, id: "host-required", direction: "CAPABILITY_DIRECTION_REQUIRE" }];
  graph.nodes.find(({ id }) => id === "hosting").capabilities = [{ ...contract, id: "host-offered", direction: "CAPABILITY_DIRECTION_OFFER" }];
  graph.relationships.push({
    id: "homepage-host", sourceId: "homepage", targetId: "hosting",
    bindsCapability: { requirementId: "host-required", offerId: "host-offered", environmentId: "preview" },
  });
  const evidence = {
    files: [...graph.nodes, ...graph.componentTypes].flatMap((entry) => entry.sourceFile ? [entry.sourceFile.path] : []),
    ontologyProjections: [],
  };
  return { graph, evidence };
}

function typeContractGraph() {
  const { graph, evidence } = componentGraph();
  const page = graph.nodes.find(({ id }) => id === "homepage");
  const host = graph.nodes.find(({ id }) => id === "hosting");
  page.inputs.push({ id: "preview-copy", schemaId: "homepage-copy-v1" });
  page.capabilities[0].inputPortIds = ["preview-copy"];
  host.outputs = [{ id: "availability", schemaId: "homepage-copy-v1" }];
  host.capabilities[0].outputPortIds = ["availability"];
  for (const node of graph.nodes.filter((entry) => entry.componentType)) {
    const type = graph.componentTypes.find(({ id }) => id === node.componentType.id);
    type.inputPorts = node.inputs ?? [];
    type.outputPorts = node.outputs ?? [];
    type.capabilities = node.capabilities ?? [];
    delete node.inputs;
    delete node.outputs;
    delete node.capabilities;
  }
  return { graph, evidence, page, host };
}

test("versioned type contracts supply ports and capabilities to instances and survive wire round-trips", () => {
  const { graph, evidence, page } = typeContractGraph();
  const type = graph.componentTypes.find(({ id }) => id === "page");
  page.inputs = [...type.inputPorts].reverse();
  const compiled = run(verifyPublishedHarnessGraph(graph, evidence));
  assert.deepEqual(compiled.toJson().nodes.find(({ id }) => id === page.id).inputs, type.inputPorts);
  assert.deepEqual(run(compiled.eligibleOffers(page.id, "host-required", "preview")), [{ nodeId: "hosting", offerId: "host-offered" }]);

  const inherited = fromBinary(ProjectGraphSchema, compiled.toBinary());
  assert.deepEqual(inherited.nodes.find(({ id }) => id === "hosting").outputs.map(({ id }) => id), ["availability"]);
  assert.deepEqual(run(readHarnessGraph(compiled.toBinary())).toJson(), compiled.toJson());
  const unmaterialized = toBinary(ProjectGraphSchema, fromJson(ProjectGraphSchema, graph));
  const receiving = run(readHarnessGraph(unmaterialized));
  const transfer = run(compiled.encodeTransfer("reader-to-homepage", payload, "preview"));
  assert.deepEqual(run(receiving.decodeTransfer(transfer, "preview")).payload, payload);

  const exported = compiled.toExportJson();
  const exportedPage = exported.nodes.find(({ id }) => id === page.id);
  assert.equal(Object.hasOwn(exportedPage, "inputs"), false);
  assert.equal(Object.hasOwn(exportedPage, "capabilities"), false);
  assert.deepEqual(exported.componentTypes.find(({ id }) => id === "page").inputPorts, type.inputPorts);
  const recompiled = run(verifyPublishedHarnessGraph(exported, evidence));
  assert.deepEqual(recompiled.toExportJson(), exported);
  assert.deepEqual(recompiled.toJson(), compiled.toJson());
});

test("typed instances reject port and capability declarations that disagree with their exact type version", () => {
  const { graph, evidence, page, host } = typeContractGraph();
  const pageType = graph.componentTypes.find(({ id }) => id === "page");
  graph.dataSchemas.push({ ...graph.dataSchemas[0], id: "homepage-copy-v2" });
  page.inputs = structuredClone(pageType.inputPorts);
  page.inputs[0].schemaId = "homepage-copy-v2";
  const portError = rejects(verifyPublishedHarnessGraph(graph, evidence), /differ from component type "page@v1"/);
  assert.equal(portError.code, "component-contract-mismatch");
  assert.equal(portError.path, "nodes.homepage.inputs");
  delete page.inputs;

  const hostType = graph.componentTypes.find(({ id }) => id === "host");
  host.capabilities = [{ ...hostType.capabilities[0], contractVersion: "v2" }];
  const capabilityError = rejects(verifyPublishedHarnessGraph(graph, evidence), /differ from component type "host@v1"/);
  assert.equal(capabilityError.path, "nodes.hosting.capabilities");
});

test("registry validation checks ports and capabilities on unused component type versions", () => {
  const { graph, evidence } = typeContractGraph();
  const type = structuredClone(graph.componentTypes.find(({ id }) => id === "host"));
  type.version = "v2";
  graph.componentTypes.push(type);
  type.outputPorts[0].schemaId = "missing-schema";
  const schemaError = rejects(verifyPublishedHarnessGraph(graph, evidence), /Unknown data schema "missing-schema"/);
  assert.equal(schemaError.path, "componentTypes.host@v2.outputPorts.availability");
  type.outputPorts[0].schemaId = "homepage-copy-v1";
  type.outputPorts.push(type.outputPorts[0]);
  rejects(verifyPublishedHarnessGraph(graph, evidence), /Duplicate port "availability"/);
  type.outputPorts.pop();
  type.capabilities[0].inputPortIds = ["availability"];
  const directionError = rejects(verifyPublishedHarnessGraph(graph, evidence), /missing or duplicate input port/);
  assert.equal(directionError.path, "componentTypes.host@v2.capabilities");
});

test("an explicitly empty type contract rejects overrides while legacy types retain instance declarations", () => {
  const { graph, evidence } = componentGraph();
  const host = graph.nodes.find(({ id }) => id === "hosting");
  const type = graph.componentTypes.find(({ id }) => id === "host");
  type.version = host.componentType.version = "v2";
  assert.equal(run(verifyPublishedHarnessGraph(graph, evidence)).toJson().nodes.find(({ id }) => id === host.id).capabilities[0].id, "host-offered");

  type.contractDeclared = true;
  const error = rejects(verifyPublishedHarnessGraph(graph, evidence), /differ from component type "host@v2"/);
  assert.equal(error.path, "nodes.hosting.capabilities");
  type.contractDeclared = false;
  rejects(verifyPublishedHarnessGraph(graph, evidence), /contract_declared/);
});

test("the published compiler verifies repository files and scopes transfers to the exact graph revision", () => {
  const { graph, evidence } = componentGraph();
  graph.nodes.push({ id: "production", name: "Production", environment: { stage: "STAGE_PRODUCTION" } });
  graph.relationships.push({ id: "ogentic-production", sourceId: "ogentic", targetId: "production", contains: {} });
  const compiled = run(verifyPublishedHarnessGraph(graph, evidence));
  assert.deepEqual(compiled.toJson().gitRevision, graph.gitRevision);
  assert.deepEqual(run(compiled.eligibleOffers("homepage", "host-required", "preview")), [{ nodeId: "hosting", offerId: "host-offered" }]);
  const wire = run(compiled.encodeTransfer("reader-to-homepage", payload, "preview"));
  const transfer = fromBinary(DataTransferSchema, wire);
  assert.equal(transfer.graphRevisionId, "graph-one");
  assert.equal(transfer.environmentId, "preview");
  assert.deepEqual(run(readHarnessGraph(compiled.toBinary()).pipe(Effect.flatMap((decoded) => decoded.decodeTransfer(wire, "preview")))).payload, payload);
  rejects(compiled.decodeTransfer(toBinary(DataTransferSchema, { ...transfer, environmentId: "production" }), "preview"), /different deployment environment/);
  rejects(compiled.encodeTransfer("reader-to-homepage", payload, "production"), /not deployed/);
  rejects(compiled.encodeTransfer("reader-to-homepage", payload), /requires a known deployment environment/);

  const newer = run(verifyPublishedHarnessGraph({ ...graph, revisionId: "graph-two" }, evidence));
  rejects(newer.decodeTransfer(wire, "preview"), /different graph revision/);

  const { revisionId: _revisionId, ...unpinnedGraph } = graph;
  const readyToPersist = run(verifyPublishedHarnessGraph(unpinnedGraph, evidence));
  rejects(readyToPersist.encodeTransfer("reader-to-homepage", payload), /requires a persisted graph revision ID/);
  const exportBytes = JSON.stringify(unpinnedGraph);
  const digest = createHash("sha256").update(exportBytes).digest("hex");
  const released = run(readPublishedHarnessRelease(exportBytes, digest, evidence));
  const releasedTransfer = fromBinary(DataTransferSchema, run(released.encodeTransfer("reader-to-homepage", payload, "preview")));
  assert.equal(releasedTransfer.graphRevisionId, digest);
  rejects(readPublishedHarnessRelease(`${exportBytes}\n`, digest, evidence), /do not match the published digest/);

  const missing = "app/homepage.ts";
  evidence.files = evidence.files.filter((file) => file !== missing);
  rejects(verifyPublishedHarnessGraph(graph, evidence), /was not verified at the pinned commit/);
  const planned = run(verifyPublishedHarnessGraph(graph, { ...evidence, plannedSourceFiles: [missing] }));
  assert.equal(planned.diagnostics[0].code, "planned-source");
  assert.equal(planned.diagnostics[0].path, "nodes.homepage.sourceFile");
  graph.nodes.find(({ id }) => id === "homepage").sourceFile.path = "../outside.ts";
  rejects(compileHarnessGraph(graph), /Invalid Git source path/);
});

test("capability and table bindings check scope, protocol, and ownership", () => {
  const { graph, evidence } = componentGraph();
  const reader = graph.nodes.find(({ id }) => id === "data-reader");
  reader.tableUses[0].operations = ["TABLE_OPERATION_MANAGE"];
  rejects(verifyPublishedHarnessGraph(graph, evidence), /Only the owning database node/);
  reader.tableUses[0].operations = ["TABLE_OPERATION_SELECT"];

  const host = graph.nodes.find(({ id }) => id === "hosting");
  host.capabilities[0].protocol = "different-v1";
  rejects(verifyPublishedHarnessGraph(graph, evidence), /incompatible capability, protocol, port schema, or environment/);
  host.capabilities[0].protocol = "placement-v1";
  host.capabilities[0].httpProfile = "HTTP_PROFILE_AIP_REST";
  rejects(verifyPublishedHarnessGraph(graph, evidence), /HTTP profile incompatible with its protocol/);
  delete host.capabilities[0].httpProfile;

  const binding = graph.relationships.pop();
  run(compileHarnessGraph(graph));
  rejects(verifyPublishedHarnessGraph(graph, evidence), /lacks a binding/);
  graph.relationships.push(binding);
  graph.relationships = graph.relationships.filter(({ id }) => id !== "website-preview");
  rejects(verifyPublishedHarnessGraph(graph, evidence), /incompatible capability, protocol, port schema, or environment/);
});

test("verified ontology schemas check format and source digest without accepting hand-authored drift", () => {
  const { graph, evidence } = componentGraph();
  const schema = graph.dataSchemas.find(({ id }) => id === "homepage-copy-v1");
  schema.jsonSchema.properties.published_at = { type: "string", format: "date-time" };
  const entityIri = "urn:ogentic:homepage";
  const artifactPath = "ontology/projects/ogentic-homepage/generated/json-schemas.json";
  const projectionId = "domain-json-v1";
  const compatibilityVersion = "2".repeat(64);
  const ontologyDigest = "3".repeat(64);
  schema.ontologyProjection = { entityIri, artifactPath, projectionId, compatibilityVersion, ontologyDigest };
  evidence.ontologyProjections.push({
    path: artifactPath, ontologyDigest,
    projections: { [entityIri]: { projectionId, compatibilityVersion, schema: structuredClone(schema.jsonSchema) } },
  });
  const compiled = run(verifyPublishedHarnessGraph(graph, evidence));
  run(compiled.encodeTransfer("reader-to-homepage", { ...payload, published_at: "2024-02-29T01:10:00.123456+14:00" }, "preview"));
  rejects(compiled.encodeTransfer("reader-to-homepage", { ...payload, published_at: "2023-02-29T01:10:00Z" }, "preview"), /Payload does not match/);
  rejects(compiled.encodeTransfer("reader-to-homepage", { ...payload, published_at: "2024-02-29T01:10:00+14:01" }, "preview"), /Payload does not match/);

  schema.jsonSchema.properties.published_at.type = "number";
  rejects(verifyPublishedHarnessGraph(graph, evidence), /differs from its verified ontology projection/);
  schema.ontologyProjection.ontologyDigest = "4".repeat(64);
  rejects(verifyPublishedHarnessGraph(graph, evidence), /unavailable at the pinned revision/);
});

test("UI placement, routes, and actions resolve versioned renderer and operation contracts", () => {
  const { graph, evidence } = componentGraph();
  const home = graph.nodes.find(({ id }) => id === "homepage");
  const type = graph.componentTypes.find(({ id }) => id === "page");
  graph.uiRoutes.push({ id: "layout", path: "/projects", rootNodeId: home.id });
  graph.uiRoutes.push({ id: "index", path: "/projects/", rootNodeId: home.id });
  graph.uiRoutes.push({ id: "root", path: "__root__", rootNodeId: home.id });
  graph.uiRoutes.push({ id: "project-ontology", path: "/projects/$projectSlug/ontology", rootNodeId: home.id });
  const child = { id: "ui-child", name: "UI child", frontend: home.frontend, componentType: home.componentType, sourceFile: { path: "app/projects.$projectSlug.tsx" } };
  graph.nodes.push(child);
  evidence.files.push(child.sourceFile.path);
  graph.relationships.push({ id: "website-ui-child", sourceId: "website", targetId: child.id, contains: {} });
  graph.uiPlacements = [{ parentNodeId: home.id, slotId: "main", childNodeId: child.id, position: 0 }];

  type.actions = [{ id: "get-page", operationContractId: "get-page", operationContractVersion: "v1" }];
  const binding = { actionId: "get-page", targetNodeId: "data-reader", operationId: "get-page" };
  home.actionBindings = [binding];
  child.actionBindings = [binding];
  graph.nodes.find(({ id }) => id === "data-reader").capabilities = [{
    id: "get-page", direction: "CAPABILITY_DIRECTION_OFFER", contractId: "get-page", contractVersion: "v1",
    protocol: "aip-rest-v1", operationId: "get-page",
  }];
  assert.equal(run(verifyPublishedHarnessGraph(graph, evidence)).toJson().uiPlacements[0].childNodeId, child.id);

  binding.operationId = "unrelated";
  rejects(verifyPublishedHarnessGraph(graph, evidence), /requires a compatible backend operation/);
  binding.operationId = "get-page";
  graph.uiPlacements.push({ parentNodeId: child.id, slotId: "main", childNodeId: home.id, position: 0 });
  rejects(verifyPublishedHarnessGraph(graph, evidence), /UI placement cycle/);
});

test("the worker verification entry point emits the normalized graph with structured evidence diagnostics", () => {
  const { graph, evidence } = typeContractGraph();
  const verifier = fileURLToPath(new URL("../../contracts/harness/verify.ts", import.meta.url));
  const runtimeFlags = process.versions.bun ? ["--no-env-file", "--no-install"] : [];
  const verify = () => spawnSync(process.execPath, [...runtimeFlags, verifier], {
    input: JSON.stringify({ graph, evidence }), encoding: "utf8",
  });
  const approved = verify();
  assert.equal(approved.status, 0, approved.stderr);
  assert.deepEqual(JSON.parse(approved.stdout).graph.gitRevision, graph.gitRevision);
  assert.deepEqual(JSON.parse(approved.stdout).graph, run(verifyPublishedHarnessGraph(graph, evidence)).toExportJson());

  evidence.files = [];
  const rejected = verify();
  assert.equal(rejected.status, 1);
  assert.deepEqual(JSON.parse(rejected.stdout).errors.map(({ severity, code }) => ({ severity, code })), [
    { severity: "error", code: "unverified-source" },
  ]);
});
