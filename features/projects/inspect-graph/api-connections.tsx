"use client";

import { useId } from "react";
import type { ResolvedApiComponent } from "@contracts/domains/projects/api-components";
import { ConnectionDisclosure } from "./connection-disclosure";

function ApiDetails({ api }: { api: ResolvedApiComponent }) {
  if (api.kind === "postgrest") {
    return (
      <div className="space-y-2">
        <dl className="space-y-2">
          <div>
            <dt className="text-muted-foreground">Supabase project</dt>
            <dd className="font-medium wrap-anywhere">{api.project}</dd>
          </div>
          {api.auth && (
            <div>
              <dt className="text-muted-foreground">Auth</dt>
              <dd className="font-medium wrap-anywhere">{api.auth}</dd>
            </div>
          )}
        </dl>
        {api.tables.length > 0 && (
          <div className="border-t pt-2">
            <p className="font-medium text-muted-foreground">Tables</p>
            <dl className="divide-y divide-border">
              {api.tables.map(({ id, qualifiedName, operations, path }) => (
                <div key={id} className="space-y-1 py-2">
                  <dt><code className="wrap-anywhere">{qualifiedName}</code></dt>
                  <dd className="text-muted-foreground">
                    <code className="block wrap-anywhere">{path}</code>
                    {operations.join(", ")}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {api.rpcs && api.rpcs.length > 0 && (
          <div className="border-t pt-2">
            <p className="font-medium text-muted-foreground">RPCs</p>
            <dl className="divide-y divide-border">
              {api.rpcs.map(({ id, signature, path }) => (
                <div key={id} className="space-y-1 py-2">
                  <dt><code className="wrap-anywhere">{signature}</code></dt>
                  <dd><code className="text-muted-foreground wrap-anywhere">{path}</code></dd>
                </div>
              ))}
            </dl>
          </div>
        )}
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
        {apis.map((api) => (
          <ConnectionDisclosure
            key={api.id}
            name={api.name}
            label={api.kind === "postgrest" ? "Supabase PostgREST Data API" : "AWS API Gateway HTTP API"}
          >
            <ApiDetails api={api} />
          </ConnectionDisclosure>
        ))}
      </ul>
    </section>
  );
}
