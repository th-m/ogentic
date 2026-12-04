"use client";

import { IconArrowUpRight, IconDatabase, IconLayoutSidebarRight, IconPackage, IconRelationManyToMany, IconServer } from "@tabler/icons-react";
import { motion, useReducedMotion } from "motion/react";
import { Fragment, useRef, useState } from "react";
import type { ResolvedApiComponent } from "@contracts/domains/projects/api-components";
import { homepageGraphNodeKeys, type HomepageGraph, type HomepageGraphNodeKey } from "@contracts/domains/projects/graph";
import type { ResolvedSupabaseResource } from "@contracts/domains/projects/supabase/spec";
import { ApiConnections } from "./api-connections";
import { SupabaseResources } from "./supabase-resources";

const appearance = {
  homepage: { Icon: IconPackage, tone: "tone-app" },
  "data-reader": { Icon: IconServer, tone: "tone-environment" },
  "database-schema": { Icon: IconDatabase, tone: "tone-database" },
} as const;

const connections = [
  { from: "homepage", to: "data-reader", outgoing: "Calls", incoming: "Called by" },
  { from: "data-reader", to: "database-schema", outgoing: "Reads tables defined by", incoming: "Defines tables read by" },
] as const;

function GraphWorkspace({ graph, apis, supabaseResources }: {
  graph: HomepageGraph;
  apis: readonly ResolvedApiComponent[];
  supabaseResources: readonly ResolvedSupabaseResource[];
}) {
  const [selected, setSelected] = useState<HomepageGraphNodeKey>("homepage");
  const buttons = useRef<Partial<Record<HomepageGraphNodeKey, HTMLButtonElement | null>>>({});
  const active = graph[selected];
  const activeAppearance = appearance[selected];
  const relationships = connections
    .filter(({ from, to }) => from === selected || to === selected)
    .map(({ from, to, incoming, outgoing }) => from === selected
      ? { id: to, label: outgoing }
      : { id: from, label: incoming });

  return (
    <div className="graph-workspace">
      <div className="graph-canvas">
        {homepageGraphNodeKeys.map((id, index) => {
          const previous = homepageGraphNodeKeys[index - 1];
          const { kind, name } = graph[id];
          const { Icon, tone } = appearance[id];
          return (
            <Fragment key={id}>
              {previous && (
                <span
                  className={"graph-edge " + tone}
                  data-highlighted={selected === previous || selected === id}
                  aria-hidden="true"
                />
              )}
              <button
                ref={(button) => { buttons.current[id] = button; }}
                type="button"
                className={"graph-node " + tone}
                aria-pressed={selected === id}
                onClick={() => setSelected(id)}
              >
                <span className="graph-icon" aria-hidden="true"><Icon size={18} stroke={1.75} /></span>
                <span className="min-w-0"><span className="graph-node-type">{kind}</span>{name}</span>
              </button>
            </Fragment>
          );
        })}
      </div>
      <aside aria-label="Node details" className={"graph-inspector " + activeAppearance.tone}>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <IconLayoutSidebarRight size={17} aria-hidden="true" className="text-primary" /> Details
        </h3>
        <div aria-live="polite" aria-atomic="true">
          <div className="graph-selection">
            <span className="graph-icon" aria-hidden="true"><activeAppearance.Icon size={18} stroke={1.75} /></span>
            <div>
              <p className="graph-selection-type">{active.kind}</p>
              <p className="text-lg font-semibold leading-tight">{active.name}</p>
            </div>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{active.summary}</p>
          <dl className="graph-facts">
            {Object.entries(active.facts).map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </div>
        <h4 className="graph-relationships-title">Source on GitHub</h4>
        {active.sources.length > 0 ? (
          <ul className="graph-relationships">
            {active.sources.map(({ key, label, href }) => (
              <li key={key}>
                <a href={href} target="_blank" rel="noopener noreferrer">
                  <span>{label}</span>
                  <IconArrowUpRight size={14} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted-foreground">Source link unavailable.</p>}
        <h4 className="graph-relationships-title">Connections</h4>
        <ul className="graph-relationships">
          {relationships.map(({ id, label }) => (
            <li key={id}>
              <button
                type="button"
                className={appearance[id].tone}
                aria-label={label + ": " + graph[id].name}
                onClick={() => {
                  setSelected(id);
                  buttons.current[id]?.focus();
                }}
              >
                <span className="graph-relationship-dot" aria-hidden="true" />
                <span><small>{label}</small><strong>{graph[id].name}</strong></span>
                <IconArrowUpRight size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {selected === "homepage" && (apis.length > 0 || supabaseResources.length > 0) && (
          <div className="mt-4 space-y-4">
            <ApiConnections apis={apis} headingAs="h4" />
            <SupabaseResources resources={supabaseResources} headingAs="h4" />
          </div>
        )}
      </aside>
    </div>
  );
}

export function HomepageGraphPreview({ graph, apis, supabaseResources = [] }: {
  graph: HomepageGraph | null;
  apis: readonly ResolvedApiComponent[];
  supabaseResources?: readonly ResolvedSupabaseResource[];
}) {
  const reducedMotion = useReducedMotion();

  return (
    <div className="relative mt-12 pb-10 md:mt-15 md:pb-16">
      <div className="graph-backplate" aria-hidden="true" />
      <motion.section
        id="graph"
        aria-labelledby="graph-title"
        initial={reducedMotion ? false : { y: 14 }}
        animate={{ y: 0 }}
        transition={{ duration: reducedMotion ? 0 : .45, ease: "easeOut" }}
        className="graph-window relative scroll-mt-5 overflow-hidden rounded-2xl border bg-card"
      >
        <div className="graph-toolbar flex flex-wrap items-center gap-3 border-b px-4 py-4 md:px-6">
          <span className="graph-icon tone-environment" aria-hidden="true"><IconRelationManyToMany size={21} /></span>
          <h2 id="graph-title" className="text-base font-semibold sm:text-lg">Ogentic project graph</h2>
        </div>
        {graph ? <GraphWorkspace graph={graph} apis={apis} supabaseResources={supabaseResources} /> : (
          <div className="space-y-4 px-4 py-8 md:px-6">
            <p role="status" className="text-sm text-muted-foreground">The project graph is temporarily unavailable.</p>
            <ApiConnections apis={apis} />
            <SupabaseResources resources={supabaseResources} />
          </div>
        )}
      </motion.section>
    </div>
  );
}
