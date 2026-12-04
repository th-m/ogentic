import assert from "node:assert/strict";
import { test } from "node:test";
import { s3Resources } from "../../../apps/ogentic/web/stories/fixtures/supabase-s3.ts";
import { resolveS3Resource } from "../../../contracts/domains/projects/supabase/s3.ts";

const [resource] = s3Resources;
const project = { id: "example-supabase", name: "Example Supabase project", kind: "supabase-project" };
const table = { id: "example-table", name: "documents", kind: "supabase-table", schema: "public", projectId: project.id };
const resources = new Map([[project.id, project], [table.id, table]]);
function resourceFor(id) {
  const match = resources.get(id);
  if (!match) throw new Error(`Unknown resource "${id}"`);
  return match;
}

test("resolves the S3 read operation and foreign table without publishing source or credential references", () => {
  const result = resolveS3Resource(resource, resourceFor);
  assert.deepEqual(
    result.connections,
    [{ label: "Supabase project", targetId: project.id, targetName: project.name }],
  );
  assert.deepEqual(
    result.details,
    [
      { label: "Source", value: "External S3 object" },
      { label: "Region", value: "us-east-1" },
      { label: "Format", value: "CSV" },
      { label: "Foreign table", value: "external.documents" },
      { label: "Operation", value: "SELECT" },
    ],
  );
  const serialized = JSON.stringify(result);
  for (const privateValue of [resource.bucket, resource.objectKey, ...Object.values(resource.credentialRefs)]) {
    assert.ok(!serialized.includes(privateValue));
  }
});

test("accepts each file format and defaults to SELECT when omitted", () => {
  for (const format of ["csv", "jsonl", "parquet"]) {
    const result = resolveS3Resource({ ...resource, format, operations: undefined }, resourceFor);
    assert.ok(result.details.some((detail) => detail.label === "Format" && detail.value === format.toUpperCase()));
    assert.ok(result.details.some((detail) => detail.label === "Operation" && detail.value === "SELECT"));
  }
});

test("rejects writes and unsupported formats", () => {
  assert.throws(
    () => resolveS3Resource({ ...resource, operations: ["select", "insert"] }, resourceFor),
    /supports only SELECT/,
  );
  assert.throws(() => resolveS3Resource({ ...resource, format: "xlsx" }, resourceFor), /format must be/);
});

test("requires all external object, foreign table, and Vault reference fields", () => {
  const invalidCases = [
    [{ bucket: "" }, /nonempty bucket/],
    [{ region: "" }, /nonempty region/],
    [{ objectKey: "" }, /nonempty object key/],
    [{ foreignTable: { ...resource.foreignTable, schema: "" } }, /nonempty foreign table schema/],
    [{ foreignTable: { ...resource.foreignTable, name: "" } }, /nonempty foreign table name/],
    [{ credentialRefs: { ...resource.credentialRefs, accessKeyId: "" } }, /nonempty Vault access key reference/],
    [{ credentialRefs: { ...resource.credentialRefs, secretAccessKey: "" } }, /nonempty Vault secret key reference/],
  ];
  for (const [overrides, message] of invalidCases) {
    assert.throws(() => resolveS3Resource({ ...resource, ...overrides }, resourceFor), message);
  }
});

test("rejects missing project references and references of the wrong kind", () => {
  assert.throws(
    () => resolveS3Resource({ ...resource, projectId: "missing" }, resourceFor),
    /Unknown resource "missing"/,
  );
  assert.throws(
    () => resolveS3Resource({ ...resource, projectId: table.id }, resourceFor),
    /must be a supabase-project/,
  );
});
