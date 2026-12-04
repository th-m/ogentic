"use client";

import { IconChevronDown } from "@tabler/icons-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ResolvedApiComponent } from "@contracts/domains/projects/api-components";

function ApiDetails({ api }: { api: ResolvedApiComponent }) {
  if (api.kind === "postgrest") {
    return (
      <div className="space-y-2">
        <dl>
          <dt className="text-muted-foreground">Supabase project</dt>
          <dd className="font-medium wrap-anywhere">{api.project}</dd>
        </dl>
        <dl className="divide-y divide-border border-t">
          {api.tables.map(({ id, qualifiedName, operations }) => (
            <div key={id} className="py-2">
              <dt><code className="wrap-anywhere">{qualifiedName}</code></dt>
              <dd className="text-muted-foreground">{operations.join(", ")}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {api.routes.map(({ method, path, integration, target, vpcLink }) => (
        <li key={`${method} ${path}`} className="space-y-1 py-2">
          <code className="font-medium wrap-anywhere">{method} {path}</code>
          <dl className="space-y-1">
            <div>
              <dt className="text-muted-foreground">Integration</dt>
              <dd className="wrap-anywhere">{integration}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Target</dt>
              <dd className="wrap-anywhere">{target}</dd>
            </div>
            {vpcLink && (
              <div>
                <dt className="text-muted-foreground">VPC link</dt>
                <dd className="wrap-anywhere">{vpcLink}</dd>
              </div>
            )}
          </dl>
        </li>
      ))}
    </ul>
  );
}

function ApiConnection({ api }: { api: ResolvedApiComponent }) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <li className="rounded-lg border bg-card text-card-foreground">
      <Button
        type="button"
        variant="ghost"
        className="group h-auto min-h-11 w-full justify-between rounded-lg px-3 py-2 text-left whitespace-normal"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}
      >
        <span className="min-w-0 wrap-anywhere">
          {api.name}
          <span className="block text-xs font-normal text-muted-foreground">
            {api.kind === "postgrest" ? "Supabase PostgREST" : "AWS API Gateway HTTP API"}
          </span>
        </span>
        <IconChevronDown aria-hidden="true" className="group-aria-expanded:rotate-180" />
      </Button>
      <div id={panelId} className="border-t px-3 py-2 text-xs leading-relaxed" hidden={!expanded}>
        <ApiDetails api={api} />
      </div>
    </li>
  );
}

export function ApiConnections({ apis, headingAs: Heading = "h3" }: {
  apis: readonly ResolvedApiComponent[];
  headingAs?: "h3" | "h4";
}) {
  const headingId = useId();
  if (!apis.length) return null;
  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-2">
      <Heading id={headingId} className="text-xs font-semibold">APIs</Heading>
      <ul className="space-y-2">
        {apis.map((api) => <ApiConnection key={api.id} api={api} />)}
      </ul>
    </section>
  );
}
