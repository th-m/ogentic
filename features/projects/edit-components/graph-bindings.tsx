import { useState } from "react";
import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import { Effect, Either } from "effect";
import { isRecord } from "@contracts/domains/projects/aip";
import { CapabilityDirection, type ProjectGraph } from "@contracts/generated/ogentic/harness/v1/graph_pb";
import { componentTypeDeclaresContract } from "@contracts/harness/component-contract";
import { Button } from "@/components/ui/button";

export function graphRecords(value: JsonValue | undefined): JsonObject[] {
  return Array.isArray(value) ? value.filter((item): item is JsonObject => isRecord(item)) : [];
}

type Requirement = { nodeId: string; requirementId: string; label: string };
type Offer = { nodeId: string; offerId: string };
type Selection = { consumer: number; environmentId: string };

type CheckedOffers = { selection: Selection; source: string } & (
  | { offers: Offer[] }
  | { error: string }
);

function displayName(node: { name: string } | undefined, id: string) {
  return node?.name || id;
}

function addBinding(graph: JsonObject, requirement: Requirement, environmentId: string, offer: Offer) {
  const relationships = graphRecords(graph.relationships);
  const previous = relationships.findIndex((relationship) => {
    const binding = relationship.bindsCapability ?? relationship.binds_capability;
    return (relationship.sourceId ?? relationship.source_id) === requirement.nodeId && isRecord(binding) &&
      (binding.requirementId ?? binding.requirement_id) === requirement.requirementId &&
      (binding.environmentId ?? binding.environment_id) === environmentId;
  });
  let id = relationships[previous]?.id;
  if (typeof id !== "string") {
    const existing = new Set(relationships.map((relationship) => relationship.id));
    const prefix = `bind-${requirement.nodeId}-${requirement.requirementId}-${environmentId}`.slice(0, 55).replace(/-+$/, "");
    id = prefix;
    for (let suffix = 2; existing.has(id); suffix++) id = `${prefix}-${suffix}`;
  }
  const binding = {
    id,
    sourceId: requirement.nodeId,
    targetId: offer.nodeId,
    bindsCapability: { requirementId: requirement.requirementId, offerId: offer.offerId, environmentId },
  };
  return { ...graph, relationships: previous === -1 ? [...relationships, binding] : relationships.map((entry, index) => index === previous ? binding : entry) };
}

export function GraphBindingChooser({ graph, definition, source, canEdit, onChange }: {
  graph: JsonObject;
  definition: ProjectGraph;
  source: string;
  canEdit: boolean;
  onChange: (graph: JsonObject) => void;
}) {
  const [selection, setSelection] = useState<Selection>({ consumer: 0, environmentId: "" });
  const [checked, setChecked] = useState<CheckedOffers | null>(null);
  const [checking, setChecking] = useState(false);
  const { nodes, componentTypes } = definition;
  const types = new Map(componentTypes.map((type) => [`${type.id}@${type.version}`, type]));
  const requirements = nodes.flatMap((node): Requirement[] => {
    const ref = node.componentType;
    const type = ref && types.get(`${ref.id}@${ref.version}`);
    const capabilities = type && componentTypeDeclaresContract(type) ? type.capabilities : node.capabilities;
    return capabilities.filter((capability) => capability.direction === CapabilityDirection.REQUIRE && node.id && capability.id)
      .map((capability) => ({ nodeId: node.id, requirementId: capability.id, label: `${displayName(node, node.id)} · ${capability.id}` }));
  });
  const environments = nodes.flatMap((node) => node.id && node.layer.case === "environment" ? [node.id] : []);
  if (!requirements.length || !environments.length) return null;

  const consumer = requirements[selection.consumer] ? selection.consumer : 0;
  const environmentId = environments.includes(selection.environmentId) ? selection.environmentId : environments[0];
  const requirement = requirements[consumer];
  const result = checked?.source === source && checked.selection.consumer === consumer && checked.selection.environmentId === environmentId ? checked : null;

  async function checkOffers() {
    setChecking(true);
    setChecked(null);
    const selected = { consumer, environmentId };
    try {
      const { compileHarnessGraph } = await import("@contracts/harness/graph");
      const compiled = Effect.runSync(Effect.either(compileHarnessGraph(graph)));
      if (Either.isLeft(compiled)) {
        const { message, path } = compiled.left;
        setChecked({ selection: selected, source, error: path ? `${path} · ${message}` : message });
        return;
      }
      const matching = Effect.runSync(Effect.either(compiled.right.eligibleOffers(requirement.nodeId, requirement.requirementId, environmentId)));
      setChecked({ selection: selected, source, ...(Either.isLeft(matching) ? { error: matching.left.message } : { offers: matching.right }) });
    } catch {
      setChecked({ selection: selected, source, error: "The graph validator could not load. Reload the page and retry." });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border p-3" aria-labelledby="component-graph-bindings">
      <h3 id="component-graph-bindings" className="text-sm font-medium">Capability connections</h3>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          Required capability
          <select value={consumer} onChange={(event) => setSelection({ consumer: Number(event.target.value), environmentId })}
            disabled={checking} className="h-9 rounded-md border border-input bg-background px-3">
            {requirements.map((entry, index) => <option key={`${entry.nodeId}/${entry.requirementId}/${index}`} value={index}>{entry.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Environment
          <select value={environmentId} onChange={(event) => setSelection({ consumer, environmentId: event.target.value })}
            disabled={checking} className="h-9 rounded-md border border-input bg-background px-3">
            {environments.map((id) => <option key={id} value={id}>{displayName(nodes.find((node) => node.id === id), id)}</option>)}
          </select>
        </label>
        <Button type="button" variant="outline" size="sm" onClick={() => void checkOffers()} disabled={checking}>{checking ? "Checking…" : "Find compatible providers"}</Button>
      </div>
      {result && ("error" in result ? <p role="alert" className="text-sm text-destructive">{result.error}</p> : (
        result.offers.length ? <ul className="divide-y text-sm">
          {result.offers.map((offer) => <li key={`${offer.nodeId}/${offer.offerId}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{displayName(nodes.find((node) => node.id === offer.nodeId), offer.nodeId)} · <code>{offer.offerId}</code></span>
            {canEdit && <Button type="button" variant="outline" size="sm" onClick={() => onChange(addBinding(graph, requirement, environmentId, offer))}>Bind in draft</Button>}
          </li>)}
        </ul> : <p role="status" className="text-sm text-muted-foreground">No compatible providers in this environment.</p>
      ))}
    </section>
  );
}
