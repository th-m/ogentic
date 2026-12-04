import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleSupabaseAppSpec } from "../../../apps/ogentic/web/stories/fixtures/supabase-app-spec.ts";
import { resolveAppSpec } from "../../../contracts/domains/projects/api-components.ts";

test("resolves every Supabase workstream in one app and keeps private S3 metadata out of the inspector", () => {
  const { apis, supabaseResources } = resolveAppSpec(exampleSupabaseAppSpec);
  const [dataApi] = apis;
  assert.equal(dataApi.kind, "postgrest");
  assert.ok(dataApi.tables.length && dataApi.rpcs?.length && dataApi.auth);
  assert.ok(dataApi.tables[0].path.startsWith("/rest/v1/"));
  assert.ok(dataApi.rpcs[0].path.startsWith("/rest/v1/rpc/"));
  const cards = new Map(supabaseResources.map((resource) => [resource.id, resource]));
  for (const resource of exampleSupabaseAppSpec.resources) {
    if (resource.kind === "supabase-project" || resource.kind === "supabase-table") continue;
    assert.equal(cards.get(resource.id)?.kind, resource.kind);
  }
  const wrapper = exampleSupabaseAppSpec.resources.find(({ kind }) => kind === "supabase-s3-wrapper");
  const inspectorData = JSON.stringify(cards.get(wrapper.id));
  for (const value of [wrapper.bucket, wrapper.objectKey, ...Object.values(wrapper.credentialRefs)]) {
    assert.equal(inspectorData.includes(value), false);
  }
});

test("rejects a second primary for the same project", () => {
  const spec = structuredClone(exampleSupabaseAppSpec);
  const primary = spec.resources.find(({ kind }) => kind === "supabase-database-compute");
  spec.resources.push({ ...primary, id: "second-primary" });
  assert.throws(() => resolveAppSpec(spec), (error) => /Duplicate primary compute/.test(error.cause?.message));
});
