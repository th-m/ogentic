import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveAutomationResource } from "../../../contracts/domains/projects/supabase/automation.ts";

const project = { id: "example-supabase", kind: "supabase-project", name: "Example Supabase" };
const edge = { id: "edge", kind: "supabase-edge-function", name: "process-queue", projectId: project.id };
const db = { id: "db-function", kind: "supabase-function", name: "Refresh records", projectId: project.id };
const other = { ...edge, id: "other-project-function", projectId: "other-project" };
const table = { id: "table", kind: "supabase-table", projectId: project.id };
const cron = {
  id: "cron", name: "Process", kind: "supabase-cron", projectId: project.id,
  schedule: "*/5 9-17 * jan-mar mon-fri", targetId: edge.id,
};
const queue = {
  id: "queue", name: "Jobs", kind: "supabase-queue", projectId: project.id,
  producerIds: [db.id], consumerIds: [edge.id], visibilityTimeoutSeconds: 30,
};

const resources = new Map([project, edge, db, other, table].map((resource) => [resource.id, resource]));
function resourceFor(id) {
  if (!resources.has(id)) throw new Error(`Unknown resource "${id}"`);
  return resources.get(id);
}

test("projects are linked to Edge Functions and their endpoints", () => {
  assert.deepEqual(resolveAutomationResource(edge, resourceFor), {
    id: edge.id,
    name: edge.name,
    kind: edge.kind,
    label: "Supabase Edge Function",
    details: [{ label: "Endpoint", value: "/functions/v1/process-queue" }],
    connections: [{ label: "Project", targetId: project.id, targetName: project.name }],
  });
});

test("Cron resolves database and Edge Function targets", () => {
  for (const target of [db, edge]) {
    const { details, connections } = resolveAutomationResource({ ...cron, targetId: target.id }, resourceFor);
    assert.deepEqual(details, [{ label: "Schedule", value: cron.schedule }]);
    assert.deepEqual(connections[1], { label: "Invokes", targetId: target.id, targetName: target.name });
  }
  const lastDay = resolveAutomationResource({ ...cron, schedule: "*/05 0 $ * *" }, resourceFor);
  assert.deepEqual(lastDay.details, [{ label: "Schedule", value: "*/05 0 $ * *" }]);
});

test("Cron rejects malformed schedules and cross-project and incompatible targets", () => {
  for (const schedule of [
    "", "60 * * * *", "@daily", "*/0 * * * *", "*/60 * * * *", "1/20 * * * *", "0 20-9 * * *",
    "* * * nope *", "* * * * *,", "0 0 $,15 * *",
  ]) {
    assert.throws(() => resolveAutomationResource({ ...cron, schedule }, resourceFor), /five-field Cron schedule/);
  }
  assert.throws(() => resolveAutomationResource({ ...cron, targetId: other.id }, resourceFor), /must belong/);
  assert.throws(() => resolveAutomationResource({ ...cron, targetId: table.id }, resourceFor), /database function or Edge Function/);
  assert.throws(() => resolveAutomationResource({ ...cron, targetId: "missing" }, resourceFor), /Unknown resource/);
});

test("queue connections identify server-side producers and consumers", () => {
  const resolved = resolveAutomationResource(queue, resourceFor);
  assert.deepEqual(resolved.details, [{ label: "Visibility timeout", value: "30 seconds" }]);
  assert.deepEqual(resolved.connections.slice(1), [
    { label: "Producer", targetId: db.id, targetName: db.name },
    { label: "Consumer", targetId: edge.id, targetName: edge.name },
  ]);
});

test("queues reject invalid timeouts and invalid producer or consumer references", () => {
  for (const visibilityTimeoutSeconds of [0, -1, 0.5, Infinity, 2_147_483_648]) {
    assert.throws(() => resolveAutomationResource({ ...queue, visibilityTimeoutSeconds }, resourceFor), /visibility timeout/);
  }
  assert.throws(() => resolveAutomationResource({ ...queue, producerIds: [other.id] }, resourceFor), /must belong/);
  assert.throws(() => resolveAutomationResource({ ...queue, consumerIds: [table.id] }, resourceFor), /database function or Edge Function/);
});
