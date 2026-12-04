import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveDataApi, resolveDataResource } from "../../../contracts/domains/projects/supabase/data-api.ts";
import { dataApis, dataResources } from "../../../apps/ogentic/web/stories/fixtures/supabase-data-api.ts";

const project = { id: "example-supabase", name: "Example Project", kind: "supabase-project" };
const otherProject = { id: "other-project", name: "Other Project", kind: "supabase-project" };
const [table, fn, auth] = dataResources;
const [api] = dataApis;

function lookup(...items) {
  const resources = new Map(items.map((item) => [item.id, item]));
  return (id) => {
    const resource = resources.get(id);
    if (!resource) throw new Error(`Unknown resource "${id}"`);
    return resource;
  };
}

const resourceFor = lookup(project, otherProject, ...dataResources);

test("preserves a table-only Data API's resolved shape", () => {
  const { rpcs, authId, ...tableOnly } = api;
  assert.deepEqual(resolveDataApi(tableOnly, resourceFor), {
    id: api.id,
    name: api.name,
    kind: "postgrest",
    project: project.name,
    tables: [{ id: table.id, qualifiedName: "public.documents", operations: ["select"], path: "/rest/v1/documents" }],
  });
});

test("resolves mixed and RPC-only APIs with signatures and Auth", () => {
  const mixed = resolveDataApi(api, resourceFor);
  const expectedRpc = { id: fn.id, signature: "public.process_documents()", path: "/rest/v1/rpc/process_documents" };
  assert.deepEqual(mixed.rpcs, [expectedRpc]);
  assert.equal(mixed.tables.length, 1);
  assert.equal(mixed.auth, auth.name);

  const overriddenFunction = { ...fn, name: "process document", arguments: ["document_id uuid", "verbose boolean"] };
  const { tables, ...rpcOnly } = api;
  const resolved = resolveDataApi(rpcOnly, lookup(project, overriddenFunction, auth));
  assert.deepEqual(resolved.tables, []);
  assert.deepEqual(resolved.rpcs, [{
    id: fn.id,
    signature: "public.process document(document_id uuid, verbose boolean)",
    path: "/rest/v1/rpc/process%20document",
  }]);
});

test("rejects empty, invalid, missing, and cross-project bindings", () => {
  assert.throws(() => resolveDataApi({ ...api, tables: [], rpcs: [] }, resourceFor), /at least one table or RPC/);
  assert.throws(() => resolveDataApi({ ...api, rpcs: [{ functionId: table.id }] }, resourceFor), /must be a supabase-function/);
  assert.throws(() => resolveDataApi({ ...api, authId: "missing" }, resourceFor), /Unknown resource "missing"/);
  assert.throws(() => resolveDataApi({ ...api, authId: fn.id }, resourceFor), /must be a supabase-auth/);

  for (const resource of dataResources) {
    const foreign = { ...resource, projectId: otherProject.id };
    assert.throws(
      () => resolveDataApi(api, lookup(project, otherProject, ...dataResources, foreign)),
      /must belong to Supabase project "example-supabase"/,
    );
  }
});

test("rejects duplicate RPC signatures with different resource IDs", () => {
  const duplicate = { ...fn, id: "duplicate-process" };
  assert.throws(() => resolveDataApi({
    ...api,
    rpcs: [...api.rpcs, { functionId: duplicate.id }],
  }, lookup(project, ...dataResources, duplicate)), /Duplicate RPC binding "public.process_documents\(\)"/);
});

test("resolves safe Auth and function details and validates their owning project", () => {
  const resolvedFn = resolveDataResource(fn, resourceFor);
  assert.deepEqual(resolvedFn.details, [{ label: "Signature", value: "public.process_documents()" }]);
  assert.deepEqual(resolvedFn.connections, [{ label: "Supabase project", targetId: project.id, targetName: project.name }]);
  assert.deepEqual(resolveDataResource(auth, resourceFor).details, [{ label: "Sign-in methods", value: "Email" }]);
  assert.throws(() => resolveDataResource({ ...auth, projectId: table.id }, resourceFor), /must be a supabase-project/);
  assert.throws(() => resolveDataResource({ ...auth, signInMethods: [" "] }, resourceFor), /at least one sign-in method/);
  assert.throws(() => resolveDataResource({ ...fn, arguments: [" "] }, resourceFor), /valid argument signature/);
});
