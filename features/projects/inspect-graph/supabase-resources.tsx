"use client";

import { useId } from "react";
import type { ResolvedSupabaseResource } from "@contracts/domains/projects/supabase/spec";
import { ConnectionDisclosure } from "./connection-disclosure";

export function SupabaseResources({ resources, headingAs: Heading = "h3" }: {
  resources: readonly ResolvedSupabaseResource[];
  headingAs?: "h3" | "h4";
}) {
  const headingId = useId();
  if (!resources.length) return null;

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-2">
      <Heading id={headingId} className="text-xs font-semibold">Supabase resources</Heading>
      <ul className="space-y-2">
        {resources.map((resource) => (
          <ConnectionDisclosure key={resource.id} name={resource.name} label={resource.label}>
            {(resource.details.length > 0 || resource.capability) && (
              <dl className="space-y-2 wrap-anywhere">
                {resource.details.map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
                {resource.capability && (
                  <div>
                    <dt className="text-muted-foreground">Capability</dt>
                    <dd>{resource.capability.requirement} · Unverified</dd>
                  </div>
                )}
              </dl>
            )}
            {resource.connections.length > 0 && (
              <dl className="mt-2 divide-y divide-border border-t wrap-anywhere">
                {resource.connections.map(({ label, targetId, targetName }) => (
                  <div key={`${label}:${targetId}`} className="py-2">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd>{targetName}</dd>
                  </div>
                ))}
              </dl>
            )}
          </ConnectionDisclosure>
        ))}
      </ul>
    </section>
  );
}
