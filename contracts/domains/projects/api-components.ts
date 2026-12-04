import { resolveAutomationResource } from "./supabase/automation.ts";
import { resolveComputeResource } from "./supabase/compute.ts";
import { resolveDataApi, resolveDataResource } from "./supabase/data-api.ts";
import { resolveS3Resource } from "./supabase/s3.ts";
import { resolveVectorResource } from "./supabase/vectors.ts";
import type {
  PostgrestApi,
  ResolvedPostgrestApi,
  ResolvedSupabaseResource,
  SupabaseIntegrationResource,
  SupabaseProject,
  SupabaseTable,
} from "./supabase/spec";

type ComponentIdentity = { id: string; name: string };
type AwsLocation = { accountId: string; region: string };

const serviceIntegrations = {
  "lambda-proxy": { targetKind: "lambda-function", label: "Lambda proxy" },
  "sqs-send-message": { targetKind: "sqs-queue", label: "SQS SendMessage" },
  "eventbridge-put-events": { targetKind: "eventbridge-bus", label: "EventBridge PutEvents" },
  "step-functions-start-execution": { targetKind: "step-functions-state-machine", label: "Step Functions StartExecution" },
} as const;

type ServiceIntegrationKind = keyof typeof serviceIntegrations;
type ServiceTargetKind = (typeof serviceIntegrations)[ServiceIntegrationKind]["targetKind"];
type PrivateTargetKind = "alb-listener" | "nlb-listener" | "cloud-map-service";

export type AppResource = SupabaseProject | SupabaseTable | SupabaseIntegrationResource | (ComponentIdentity & (
  | { kind: ServiceTargetKind }
  | ({ kind: PrivateTargetKind | "vpc-link" } & AwsLocation)
));
type GatewayIntegration =
  | { kind: ServiceIntegrationKind; targetId: string }
  | { kind: "private-http-proxy"; targetId: string; vpcLinkId: string };

type GatewayRoute = {
  method: "ANY" | "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  path: `/${string}`;
  integration: GatewayIntegration;
};

export type ApiComponent = PostgrestApi | (ComponentIdentity & {
  kind: "api-gateway";
  routes: readonly GatewayRoute[];
} & AwsLocation);

export type AppOntologyBinding = {
  entityIri: string;
  layer: "database" | "api" | "ui" | "rust";
  module: string;
};

export type VerifiedEntity<Entity, CurrentVersion extends string, AcceptedVersion extends CurrentVersion> = Entity;

export type AppSpec = {
  id: string;
  resources: readonly AppResource[];
  apis: readonly ApiComponent[];
  ontologyBindings?: readonly AppOntologyBinding[];
};

export type ResolvedApiComponent = ResolvedPostgrestApi | (ComponentIdentity & {
      kind: "api-gateway";
      routes: {
        method: GatewayRoute["method"];
        path: string;
        integration: string;
        target: string;
        vpcLink?: string;
      }[];
});

function addId(ids: Set<string>, id: string) {
  if (!id.trim()) throw new Error("Component ID must be nonempty");
  if (ids.has(id)) throw new Error(`Duplicate component ID "${id}"`);
  ids.add(id);
}

function sameLocation(first: AwsLocation, second: AwsLocation) {
  return first.accountId === second.accountId && first.region === second.region;
}

function resolveGatewayRoute(
  api: Extract<ApiComponent, { kind: "api-gateway" }>,
  { method, path, integration }: GatewayRoute,
  resourceFor: (id: string) => AppResource,
): Extract<ResolvedApiComponent, { kind: "api-gateway" }>["routes"][number] {
  const target = resourceFor(integration.targetId);

  if (integration.kind === "private-http-proxy") {
    if (target.kind !== "alb-listener" && target.kind !== "nlb-listener" && target.kind !== "cloud-map-service") {
      throw new Error(`Private HTTP proxy cannot target "${target.id}" (${target.kind})`);
    }
    const link = resourceFor(integration.vpcLinkId);
    if (link.kind !== "vpc-link") throw new Error(`Resource "${link.id}" must be a VPC link`);
    if (!sameLocation(api, target) || !sameLocation(api, link)) {
      throw new Error("The HTTP API, private target, and VPC link must be in the same AWS account and region");
    }
    return { method, path, integration: "Private HTTP proxy", target: target.name, vpcLink: link.name };
  }

  const definition = serviceIntegrations[integration.kind];
  if (target.kind !== definition.targetKind) {
    throw new Error(`${definition.label} requires a ${definition.targetKind} target. "${target.id}" is ${target.kind}`);
  }
  return { method, path, integration: definition.label, target: target.name };
}

export function resolveAppSpec(spec: AppSpec): {
  apis: ResolvedApiComponent[];
  supabaseResources: ResolvedSupabaseResource[];
} {
  const bindings = new Set<string>();
  for (const { entityIri, layer, module } of spec.ontologyBindings ?? []) {
    if (!/^[a-z][a-z\d+.-]*:\S+$/i.test(entityIri)) {
      throw new Error(`Ontology binding in "${module}" requires an absolute entity IRI`);
    }
    if (!/\.(?:tsx?|rs)$/.test(module) || module.includes("\\") ||
        module.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error(`Ontology binding module "${module}" must be a repository-relative Rust or TypeScript file`);
    }
    const binding = `${layer}/${module}/${entityIri}`;
    if (bindings.has(binding)) throw new Error(`Duplicate ontology binding for "${entityIri}" in "${module}"`);
    bindings.add(binding);
  }

  const ids = new Set<string>();
  const resources = new Map<string, AppResource>();
  for (const resource of spec.resources) {
    addId(ids, resource.id);
    resources.set(resource.id, resource);
  }

  function resourceFor(id: string) {
    const resource = resources.get(id);
    if (!resource) throw new Error(`Unknown resource "${id}"`);
    return resource;
  }

  const supabaseResources: ResolvedSupabaseResource[] = [];
  const primaryProjects = new Set<string>();
  for (const resource of spec.resources) {
    if ("projectId" in resource && resources.get(resource.projectId)?.kind !== "supabase-project") {
      const kind = resource.kind === "supabase-table" ? "Table" : "Resource";
      throw new Error(`${kind} "${resource.id}" must reference a Supabase project. Found "${resource.projectId}"`);
    }
    try {
      switch (resource.kind) {
        case "supabase-auth":
        case "supabase-function":
          supabaseResources.push(resolveDataResource(resource, resourceFor));
          break;
        case "supabase-cron":
        case "supabase-edge-function":
        case "supabase-queue":
          supabaseResources.push(resolveAutomationResource(resource, resourceFor));
          break;
        case "supabase-s3-wrapper":
          supabaseResources.push(resolveS3Resource(resource, resourceFor));
          break;
        case "supabase-vector-bucket":
        case "supabase-vector-column":
          supabaseResources.push(resolveVectorResource(resource, resourceFor));
          break;
        case "supabase-database-compute":
          if (primaryProjects.has(resource.projectId)) throw new Error(`Duplicate primary compute for project "${resource.projectId}"`);
          primaryProjects.add(resource.projectId);
          supabaseResources.push(resolveComputeResource(resource, resourceFor));
          break;
        case "supabase-read-replica":
        case "postgres-database":
        case "postgres-age-graph":
          supabaseResources.push(resolveComputeResource(resource, resourceFor));
          break;
      }
    } catch (error) {
      throw new Error(`Resource "${resource.id}"`, { cause: error });
    }
  }

  const apis = spec.apis.map((api): ResolvedApiComponent => {
    addId(ids, api.id);
    const identity = { id: api.id, name: api.name };

    try {
      if (api.kind === "postgrest") {
        return resolveDataApi(api, resourceFor);
      }

      const routeKeys = new Set<string>();
      return {
        ...identity,
        kind: api.kind,
        routes: api.routes.map((route) => {
          const routeKey = `${route.method} ${route.path}`;
          if (!route.path.startsWith("/") || /[?#\s]/.test(route.path)) {
            throw new Error(`Invalid route "${routeKey}"`);
          }
          const key = routeKey.replace(/\{[^/{}+]+(\+)?\}/g, "{$1}");
          if (routeKeys.has(key)) throw new Error(`Duplicate route "${routeKey}"`);
          routeKeys.add(key);

          try {
            return resolveGatewayRoute(api, route, resourceFor);
          } catch (error) {
            throw new Error(routeKey, { cause: error });
          }
        }),
      };
    } catch (error) {
      throw new Error(`API "${api.id}"`, { cause: error });
    }
  });
  return { apis, supabaseResources };
}

export function resolveAppApis(spec: AppSpec): ResolvedApiComponent[] {
  return resolveAppSpec(spec).apis;
}
