import {
  connection,
  projectResource,
  resourceOfKind,
  type DataResource,
  type PostgrestApi,
  type ResolvedPostgrestApi,
  type ResolvedSupabaseResource,
  type ResourceLookup,
} from "./spec.ts";

function functionSignature(fn: Extract<DataResource, { kind: "supabase-function" }>) {
  if (!fn.schema.trim() || !fn.name.trim() || fn.arguments.some((argument) => !argument.trim())) {
    throw new Error(`Function "${fn.id}" requires a schema, name, and valid argument signature`);
  }
  return `${fn.schema}.${fn.name}(${fn.arguments.map((argument) => argument.trim()).join(", ")})`;
}

export function resolveDataApi(api: PostgrestApi, resourceFor: ResourceLookup): ResolvedPostgrestApi {
  const project = resourceOfKind(resourceFor, api.projectId, "supabase-project");
  const tableBindings = api.tables ?? [];
  const rpcBindings = api.rpcs ?? [];
  if (!tableBindings.length && !rpcBindings.length) throw new Error("PostgREST requires at least one table or RPC");

  const tableNames = new Set<string>();
  const tables = tableBindings.map(({ tableId, operations }) => {
    const table = resourceFor(tableId);
    if (table.kind !== "supabase-table" || table.projectId !== project.id) {
      throw new Error(`Table "${tableId}" must belong to Supabase project "${project.id}"`);
    }
    const qualifiedName = `${table.schema}.${table.name}`;
    if (tableNames.has(qualifiedName)) throw new Error(`Duplicate table binding "${qualifiedName}"`);
    if (!operations.length) throw new Error(`Table "${tableId}" must declare an operation`);
    tableNames.add(qualifiedName);
    return { id: tableId, qualifiedName, operations, path: `/rest/v1/${encodeURIComponent(table.name)}` };
  });

  const signatures = new Set<string>();
  const rpcs = rpcBindings.map(({ functionId }) => {
    const fn = resourceOfKind(resourceFor, functionId, "supabase-function");
    projectResource(resourceFor, functionId, project.id);
    const signature = functionSignature(fn);
    if (signatures.has(signature)) throw new Error(`Duplicate RPC binding "${signature}"`);
    signatures.add(signature);
    return { id: fn.id, signature, path: `/rest/v1/rpc/${encodeURIComponent(fn.name)}` };
  });

  const result: ResolvedPostgrestApi = { id: api.id, name: api.name, kind: api.kind, project: project.name, tables };
  if (rpcs.length) result.rpcs = rpcs;
  if (api.authId !== undefined) {
    const auth = resourceOfKind(resourceFor, api.authId, "supabase-auth");
    projectResource(resourceFor, api.authId, project.id);
    result.auth = auth.name;
  }
  return result;
}

export function resolveDataResource(resource: DataResource, resourceFor: ResourceLookup): ResolvedSupabaseResource {
  const project = resourceOfKind(resourceFor, resource.projectId, "supabase-project");
  const { id, name, kind } = resource;
  const connections = [connection("Supabase project", project)];
  if (resource.kind === "supabase-function") {
    return {
      id, name, kind, label: "Postgres function", connections,
      details: [{ label: "Signature", value: functionSignature(resource) }],
    };
  }
  if (!resource.signInMethods.length || resource.signInMethods.some((method) => !method.trim())) {
    throw new Error(`Auth resource "${id}" requires at least one sign-in method`);
  }
  return {
    id, name, kind, label: "Supabase Auth", connections,
    details: [{ label: "Sign-in methods", value: resource.signInMethods.join(", ") }],
  };
}
