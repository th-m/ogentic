import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveComputeResource } from "../../../contracts/domains/projects/supabase/compute.ts";
import { computeResources } from "../../../apps/ogentic/web/stories/fixtures/supabase-compute.ts";

const [primary, replica, postgres, graph] = computeResources;
const project = { id: "example-supabase", name: "Example Supabase", kind: "supabase-project" };
const otherProject = { id: "other-supabase", name: "Other Supabase", kind: "supabase-project" };
const resources = new Map([project, otherProject, ...computeResources].map((resource) => [resource.id, resource]));

function resourceFor(id) {
  const resource = resources.get(id);
  if (!resource) throw new Error(`Unknown resource "${id}"`);
  return resource;
}

test("shows declared primary compute and a read-only replica linked to it", () => {
  const resolvedPrimary = resolveComputeResource(primary, resourceFor);
  const resolvedReplica = resolveComputeResource(replica, resourceFor);

  assert.deepEqual(resolvedPrimary.details, [
    { label: "Region", value: "us-east-1" },
    { label: "Compute size", value: "Small" },
  ]);
  assert.equal(resolvedPrimary.connections[0].targetId, project.id);
  assert.deepEqual(resolvedReplica.details, [
    { label: "Region", value: "eu-west-1" },
    { label: "Access", value: "Read-only" },
  ]);
  assert.equal(resolvedReplica.connections[0].targetId, primary.id);
});

test("rejects invalid hosted compute declarations and replica primary targets", () => {
  assert.throws(() => resolveComputeResource({ ...primary, projectId: "missing" }, resourceFor), /Unknown resource/);
  assert.throws(() => resolveComputeResource({ ...primary, size: " " }, resourceFor), /requires a region and compute size/);
  assert.throws(() => resolveComputeResource({ ...replica, region: "" }, resourceFor), /requires a region/);
  assert.throws(() => resolveComputeResource({ ...replica, projectId: otherProject.id }, resourceFor), /must belong to Supabase project/);
  assert.throws(() => resolveComputeResource({ ...replica, primaryId: replica.id }, resourceFor), /must be primary database compute/);
});

test("shows AGE on either Postgres target as declared and unverified", () => {
  for (const target of [postgres, project]) {
    const resolvedGraph = resolveComputeResource({ ...graph, targetId: target.id }, resourceFor);
    assert.deepEqual(resolvedGraph.details, [{ label: "Graph", value: graph.graph }]);
    assert.deepEqual(resolvedGraph.connections, [
      { label: "Postgres target", targetId: target.id, targetName: target.name },
    ]);
    assert.deepEqual(resolvedGraph.capability, { requirement: "age", status: "unverified" });
  }
  assert.equal(resolveComputeResource(postgres, resourceFor).label, "Postgres Database");
});

test("rejects AGE graph links to other resource kinds and blank graph names", () => {
  assert.throws(() => resolveComputeResource({ ...graph, targetId: replica.id }, resourceFor), /must be a Postgres database or Supabase project/);
  assert.throws(() => resolveComputeResource({ ...graph, graph: " " }, resourceFor), /requires a graph name/);
});
