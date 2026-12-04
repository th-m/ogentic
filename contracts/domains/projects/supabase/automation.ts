import { connection, projectResource, resourceOfKind } from "./spec.ts";
import type { AutomationResource, ResolvedSupabaseResource, ResourceLookup } from "./spec.ts";

type CronField = {
  min: number;
  max: number;
  names?: readonly string[];
  allowsLastDay?: boolean;
};

const cronFields: readonly CronField[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31, allowsLastDay: true },
  { min: 1, max: 12, names: ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] },
  { min: 0, max: 7, names: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] },
];

function cronValue(value: string, field: CronField): number {
  if (/^\d+$/.test(value)) return Number(value);
  const index = field.names?.indexOf(value.toLowerCase()) ?? -1;
  return index < 0 ? NaN : field.min + index;
}

function isCronPart(part: string, field: CronField): boolean {
  const [range, step, ...extraSteps] = part.split("/");
  if (extraSteps.length) return false;
  if (step !== undefined && (!/^\d+$/.test(step) || Number(step) < 1 || Number(step) > field.max)) return false;
  if (range === "*") return true;

  const [start, end, ...extraValues] = range.split("-");
  if (extraValues.length || (step !== undefined && end === undefined)) return false;
  const first = cronValue(start, field);
  const last = end === undefined ? first : cronValue(end, field);
  return first >= field.min && first <= last && last <= field.max;
}

function resolveSchedule(value: string): string {
  const fields = value.trim().split(/\s+/);
  const valid = fields.length === cronFields.length && cronFields.every((field, index) => {
    const value = fields[index];
    if (value === "$") return field.allowsLastDay === true;
    return value.split(",").every((part) => isCronPart(part, field));
  });
  if (!valid) {
    throw new Error("Expected a valid five-field Cron schedule");
  }
  return fields.join(" ");
}

function resolveFunction(resourceFor: ResourceLookup, id: string, projectId: string) {
  const target = projectResource(resourceFor, id, projectId);
  if (target.kind !== "supabase-function" && target.kind !== "supabase-edge-function") {
    throw new Error(`Resource "${id}" must be a Supabase database function or Edge Function`);
  }
  return target;
}

export function resolveAutomationResource(
  resource: AutomationResource,
  resourceFor: ResourceLookup,
): ResolvedSupabaseResource {
  const { id, name, kind, projectId } = resource;
  const project = resourceOfKind(resourceFor, projectId, "supabase-project");
  const identity = { id, name, kind };
  const projectLink = connection("Project", project);

  switch (kind) {
    case "supabase-edge-function":
      return {
        ...identity,
        label: "Supabase Edge Function",
        details: [{ label: "Endpoint", value: `/functions/v1/${encodeURIComponent(name)}` }],
        connections: [projectLink],
      };
    case "supabase-cron":
      return {
        ...identity,
        label: "Supabase Cron",
        details: [{ label: "Schedule", value: resolveSchedule(resource.schedule) }],
        connections: [projectLink, connection("Invokes", resolveFunction(resourceFor, resource.targetId, projectId))],
      };
    case "supabase-queue":
      if (!Number.isInteger(resource.visibilityTimeoutSeconds)
        || resource.visibilityTimeoutSeconds < 1 || resource.visibilityTimeoutSeconds > 2_147_483_647) {
        throw new Error("Queue visibility timeout must be a positive integer in seconds");
      }
      return {
        ...identity,
        label: "Supabase Queue",
        details: [{ label: "Visibility timeout", value: `${resource.visibilityTimeoutSeconds} seconds` }],
        connections: [
          projectLink,
          ...resource.producerIds.map((targetId) => connection("Producer", resolveFunction(resourceFor, targetId, projectId))),
          ...resource.consumerIds.map((targetId) => connection("Consumer", resolveFunction(resourceFor, targetId, projectId))),
        ],
      };
  }
}
