import { connection, projectResource, resourceOfKind } from "./spec.ts";
import type { ComputeResource, ResolvedSupabaseResource, ResourceLookup } from "./spec.ts";

export function resolveComputeResource(
  resource: ComputeResource,
  resourceFor: ResourceLookup,
): ResolvedSupabaseResource {
  const identity = { id: resource.id, name: resource.name, kind: resource.kind };

  switch (resource.kind) {
    case "supabase-database-compute": {
      const project = resourceOfKind(resourceFor, resource.projectId, "supabase-project");
      if (!resource.region.trim() || !resource.size.trim()) {
        throw new Error("Primary database compute requires a region and compute size");
      }
      return {
        ...identity,
        label: "Supabase Primary Database",
        details: [
          { label: "Region", value: resource.region },
          { label: "Compute size", value: resource.size },
        ],
        connections: [connection("Supabase project", project)],
      };
    }
    case "supabase-read-replica": {
      resourceOfKind(resourceFor, resource.projectId, "supabase-project");
      const primary = projectResource(resourceFor, resource.primaryId, resource.projectId);
      if (primary.kind !== "supabase-database-compute") {
        throw new Error(`Resource "${primary.id}" must be primary database compute`);
      }
      if (!resource.region.trim()) throw new Error("A read replica requires a region");
      return {
        ...identity,
        label: "Supabase Read Replica",
        details: [
          { label: "Region", value: resource.region },
          { label: "Access", value: "Read-only" },
        ],
        connections: [connection("Primary database", primary)],
      };
    }
    case "postgres-database":
      return { ...identity, label: "Postgres Database", details: [], connections: [] };
    case "postgres-age-graph": {
      const target = resourceFor(resource.targetId);
      if (target.kind !== "postgres-database" && target.kind !== "supabase-project") {
        throw new Error(`Resource "${target.id}" must be a Postgres database or Supabase project`);
      }
      if (!resource.graph.trim()) throw new Error("An Apache AGE graph requires a graph name");
      return {
        ...identity,
        label: "Apache AGE App Graph",
        details: [{ label: "Graph", value: resource.graph }],
        connections: [connection("Postgres target", target)],
        capability: { requirement: "age", status: "unverified" },
      };
    }
  }
}
