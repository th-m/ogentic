import assert from "node:assert/strict";
import { test } from "node:test";
import { appSpec, homepageTables } from "../apps/ogentic/web/app-spec.ts";
import { exampleAwsAppSpec } from "../apps/ogentic/web/stories/fixtures/aws-api-app-spec.ts";
import { resolveAppApis } from "../contracts/domains/projects/api-components.ts";

function messages(error) {
  return error instanceof Error ? [error.message, ...messages(error.cause)] : [];
}

function assertInvalid(spec, expected) {
  assert.throws(() => resolveAppApis(spec), (error) => expected.test(messages(error).join(" ")));
}

test("resolves the homepage's schema-qualified PostgREST tables as select-only", () => {
  const [api] = resolveAppApis(appSpec);
  assert.equal(api.kind, "postgrest");
  assert.deepEqual(api.tables.map((table) => table.qualifiedName), Object.values(homepageTables).map((name) => `public.${name}`));
  for (const table of api.tables) assert.deepEqual(table.operations, ["select"]);
});

test("resolves each AWS integration in the example", () => {
  const [api] = resolveAppApis(exampleAwsAppSpec);
  assert.deepEqual(api.routes.map(({ integration, target }) => [integration, target]), [
    ["Lambda proxy", "List orders function"],
    ["SQS SendMessage", "Orders queue"],
    ["EventBridge PutEvents", "Orders event bus"],
    ["Step Functions StartExecution", "Order workflow"],
    ["Private HTTP proxy", "Inventory ALB listener"],
  ]);
  assert.equal(api.routes[4].vpcLink, "Services VPC link");
});

test("rejects duplicate component IDs and table bindings", () => {
  const duplicateId = structuredClone(appSpec);
  duplicateId.apis[0].id = duplicateId.resources[0].id;
  assertInvalid(duplicateId, /Duplicate component ID/);

  const duplicateTable = structuredClone(appSpec);
  duplicateTable.apis[0].tables.push(duplicateTable.apis[0].tables[0]);
  assertInvalid(duplicateTable, /Duplicate table binding/);
});

test("rejects missing resources and tables from a different Supabase project", () => {
  const missing = structuredClone(appSpec);
  missing.apis[0].tables[0].tableId = "missing-table";
  assertInvalid(missing, /Unknown resource "missing-table"/);

  const otherProject = structuredClone(appSpec);
  otherProject.resources.push({ id: "other", name: "Other", kind: "supabase-project" });
  otherProject.resources.find(({ id }) => id === homepageTables.content).projectId = "other";
  assertInvalid(otherProject, /must belong to Supabase project/);
});

test("rejects duplicate routes including routes that differ only in parameter names", () => {
  const spec = structuredClone(exampleAwsAppSpec);
  const { routes } = spec.apis[0];
  const privateRoute = routes[4];
  routes.push({ ...privateRoute, path: "/inventory/{name}" });
  assertInvalid(spec, /Duplicate route "GET \/inventory\/\{name\}"/);
});

test("rejects incompatible service targets and includes the failing route", () => {
  const spec = structuredClone(exampleAwsAppSpec);
  spec.apis[0].routes[1].integration.targetId = "list-orders";
  assertInvalid(spec, /POST \/orders SQS SendMessage requires a sqs-queue/);
});

test("checks the VPC link type and AWS location for a private integration", () => {
  const wrongLink = structuredClone(exampleAwsAppSpec);
  wrongLink.apis[0].routes[4].integration.vpcLinkId = "orders-queue";
  assertInvalid(wrongLink, /must be a VPC link/);

  const wrongRegion = structuredClone(exampleAwsAppSpec);
  wrongRegion.resources.find(({ id }) => id === "services-link").region = "us-west-2";
  assertInvalid(wrongRegion, /must be in the same AWS account and region/);

  const wrongAccount = structuredClone(exampleAwsAppSpec);
  wrongAccount.resources.find(({ id }) => id === "inventory-listener").accountId = "111111111111";
  assertInvalid(wrongAccount, /must be in the same AWS account and region/);
});

test("supports private HTTP proxies through NLB listeners and Cloud Map services", () => {
  for (const kind of ["nlb-listener", "cloud-map-service"]) {
    const spec = structuredClone(exampleAwsAppSpec);
    const target = spec.resources.find(({ id }) => id === "inventory-listener");
    target.kind = kind;
    target.name = "Inventory " + kind;
    assert.equal(resolveAppApis(spec)[0].routes[4].target, target.name);
  }
});
