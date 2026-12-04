import assert from "node:assert/strict";
import test from "node:test";
import { vectorResources } from "../../../apps/ogentic/web/stories/fixtures/supabase-vectors.ts";
import { resolveVectorResource } from "../../../contracts/domains/projects/supabase/vectors.ts";

const [column, bucket] = vectorResources;
const project = { kind: "supabase-project", id: "example-supabase", name: "Example Supabase" };
const table = {
  kind: "supabase-table",
  id: "example-documents",
  name: "documents",
  projectId: project.id,
  schema: "public",
};

function lookup(...resources) {
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  return (id) => {
    const resource = byId.get(id);
    if (!resource) throw new Error(`Unknown resource "${id}"`);
    return resource;
  };
}

test("pgvector columns expose the qualified column, index, and table and project links", () => {
  const resolved = resolveVectorResource(column, lookup(project, table));
  assert.equal(resolved.label, "pgvector column");
  assert.deepEqual(resolved.details, [
    { label: "Column", value: "public.documents.embedding" },
    { label: "Dimensions", value: "1536" },
    { label: "Distance", value: "cosine" },
    { label: "Index", value: "hnsw" },
  ]);
  assert.deepEqual(resolved.connections, [
    { label: "Table", targetId: table.id, targetName: table.name },
    { label: "Supabase project", targetId: project.id, targetName: project.name },
  ]);
});

test("pgvector columns reject missing and incompatible tables and cross-project links", () => {
  assert.throws(() => resolveVectorResource(column, lookup(project)), /Unknown resource/);
  assert.throws(() => resolveVectorResource({ ...column, tableId: project.id }, lookup(project, table)), /must be a supabase-table/);
  assert.throws(() => resolveVectorResource(column, lookup(project, { ...table, projectId: "another-project" })), /must belong to Supabase project/);
});

test("pgvector validates metric, index, and indexed or unindexed column dimensions", () => {
  const resourceFor = lookup(project, table);
  assert.throws(() => resolveVectorResource({ ...column, distance: "euclidean" }, resourceFor), /Unsupported pgvector distance/);
  assert.throws(() => resolveVectorResource({ ...column, index: "btree" }, resourceFor), /Unsupported pgvector index/);
  assert.throws(() => resolveVectorResource({ ...column, dimensions: 2001 }, resourceFor), /from 1 to 2000/);
  assert.throws(() => resolveVectorResource({ ...column, index: undefined, dimensions: 16001 }, resourceFor), /from 1 to 16000/);
  assert.doesNotThrow(() => resolveVectorResource({ ...column, index: undefined, dimensions: 3000 }, resourceFor));
});

test("Vector Buckets show their indexes while hosted availability remains unverified", () => {
  const resolved = resolveVectorResource(bucket, lookup(project, table));
  assert.equal(resolved.label, "Supabase Vector Bucket");
  assert.deepEqual(resolved.details, [{ label: "document-search", value: "1536 dimensions · cosine" }]);
  assert.deepEqual(resolved.capability, { requirement: "Supabase Storage Vector Buckets", status: "unverified" });
  assert.doesNotThrow(() => resolveVectorResource({ ...bucket, indexes: [] }, lookup(project, table)));
});

test("Vector Buckets reject invalid index names, duplicate indexes, dimensions, and metrics", () => {
  const [index] = bucket.indexes;
  const resourceFor = lookup(project, table);
  for (const name of ["Not valid", "a".repeat(46)]) {
    assert.throws(() => resolveVectorResource({ ...bucket, indexes: [{ ...index, name }] }, resourceFor), /Invalid Vector Bucket index name/);
  }
  assert.doesNotThrow(() => resolveVectorResource({ ...bucket, indexes: [{ ...index, name: "documents.v2" }] }, resourceFor));
  assert.throws(() => resolveVectorResource({ ...bucket, indexes: [index, index] }, resourceFor), /Duplicate Vector Bucket index/);
  for (const dimensions of [0, 1.25, 4097]) {
    assert.throws(() => resolveVectorResource({ ...bucket, indexes: [{ ...index, dimensions }] }, resourceFor), /from 1 to 4096/);
  }
  assert.throws(() => resolveVectorResource({ ...bucket, indexes: [{ ...index, distance: "inner-product" }] }, resourceFor), /Unsupported Vector Bucket distance/);
  assert.throws(() => resolveVectorResource({ ...bucket, projectId: table.id }, resourceFor), /must be a supabase-project/);
});
