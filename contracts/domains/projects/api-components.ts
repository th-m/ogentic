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

export type AppResource = ComponentIdentity & (
  | { kind: "supabase-project" }
  | { kind: "supabase-table"; projectId: string; schema: string }
  | { kind: ServiceTargetKind }
  | ({ kind: PrivateTargetKind | "vpc-link" } & AwsLocation)
);

type TableOperation = "select" | "insert" | "update" | "delete";
type GatewayIntegration =
  | { kind: ServiceIntegrationKind; targetId: string }
  | { kind: "private-http-proxy"; targetId: string; vpcLinkId: string };

type GatewayRoute = {
  method: "ANY" | "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  path: `/${string}`;
  integration: GatewayIntegration;
};

export type ApiComponent = ComponentIdentity & (
  | {
      kind: "postgrest";
      projectId: string;
      tables: readonly { tableId: string; operations: readonly TableOperation[] }[];
    }
  | ({ kind: "api-gateway"; routes: readonly GatewayRoute[] } & AwsLocation)
);

export type AppSpec = {
  id: string;
  resources: readonly AppResource[];
  apis: readonly ApiComponent[];
};

export type ResolvedApiComponent = ComponentIdentity & (
  | {
      kind: "postgrest";
      project: string;
      tables: { id: string; qualifiedName: string; operations: readonly TableOperation[] }[];
    }
  | {
      kind: "api-gateway";
      routes: {
        method: GatewayRoute["method"];
        path: string;
        integration: string;
        target: string;
        vpcLink?: string;
      }[];
    }
);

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

export function resolveAppApis(spec: AppSpec): ResolvedApiComponent[] {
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

  for (const resource of spec.resources) {
    if (resource.kind === "supabase-table" && resources.get(resource.projectId)?.kind !== "supabase-project") {
      throw new Error(`Table "${resource.id}" must reference a Supabase project. Found "${resource.projectId}"`);
    }
  }

  return spec.apis.map((api) => {
    addId(ids, api.id);
    const identity = { id: api.id, name: api.name };

    try {
      if (api.kind === "postgrest") {
        const project = resourceFor(api.projectId);
        if (project.kind !== "supabase-project") throw new Error(`Resource "${project.id}" must be a Supabase project`);
        if (!api.tables.length) throw new Error("PostgREST requires at least one table");

        const tables = new Set<string>();
        return {
          ...identity,
          kind: api.kind,
          project: project.name,
          tables: api.tables.map(({ tableId, operations }) => {
            const table = resourceFor(tableId);
            if (table.kind !== "supabase-table" || table.projectId !== project.id) {
              throw new Error(`Table "${tableId}" must belong to Supabase project "${project.id}"`);
            }
            const qualifiedName = `${table.schema}.${table.name}`;
            if (tables.has(qualifiedName)) throw new Error(`Duplicate table binding "${qualifiedName}"`);
            if (!operations.length) throw new Error(`Table "${tableId}" must declare an operation`);
            tables.add(qualifiedName);
            return { id: tableId, qualifiedName, operations };
          }),
        };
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
}
