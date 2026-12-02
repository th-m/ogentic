"use client";

import {
  IconArrowUpRight, IconBox, IconBuilding, IconDatabase, IconGitBranch,
  IconLayoutSidebarRight, IconPackage, IconRelationManyToMany, IconRocket,
} from "@tabler/icons-react";
import { motion, useReducedMotion } from "motion/react";
import { useRef, useState, type CSSProperties } from "react";

const nodes = {
  app: {
    type: "Application", name: "Docs web", Icon: IconPackage,
    description: "The docs website is an Nx app with its own preview environment.",
    facts: { Project: "docs-web", Workspace: "Nx" },
  },
  environment: {
    type: "Environment", name: "Preview", Icon: IconGitBranch,
    description: "This environment groups the preview deployment and the resources it uses.",
    facts: { Stage: "Preview", Region: "us-east-1" },
  },
  deployment: {
    type: "Deployment", name: "Preview build", Icon: IconRocket,
    description: "A sample deployment of the docs app to the preview environment.",
    facts: { Build: "preview-014", Status: "Succeeded" },
  },
  storage: {
    type: "Storage", name: "Artifacts", Icon: IconBox,
    description: "The build publishes its static files to this storage bucket.",
    facts: { Resource: "FileBucket", Contents: "Build outputs" },
  },
  stack: {
    type: "Infrastructure", name: "Web stack", Icon: IconBuilding,
    description: "This stack describes the infrastructure for the preview website.",
    facts: { Provider: "CloudFormation", Scope: "Preview" },
  },
  database: {
    type: "Database", name: "Docs metadata", Icon: IconDatabase,
    description: "The app uses this PostgreSQL database for document metadata.",
    facts: { Engine: "PostgreSQL", Stores: "Document metadata" },
  },
} as const;

type NodeId = keyof typeof nodes;

const layout = {
  app: { column: "left", row: 50 },
  environment: { column: "middle", row: 50 },
  deployment: { column: "right", row: 15 },
  storage: { column: "right", row: 38 },
  stack: { column: "right", row: 62 },
  database: { column: "right", row: 85 },
} as const satisfies Record<NodeId, { column: string; row: number }>;

const nodeIds = Object.keys(nodes) as NodeId[];

const edges = [
  { from: "app", to: "environment", outgoing: "Runs in", incoming: "Application" },
  { from: "environment", to: "deployment", outgoing: "Latest deployment", incoming: "Environment" },
  { from: "environment", to: "storage", outgoing: "Artifact storage", incoming: "Environment" },
  { from: "environment", to: "stack", outgoing: "Infrastructure stack", incoming: "Environment" },
  { from: "environment", to: "database", outgoing: "Metadata store", incoming: "Environment" },
] as const satisfies { from: NodeId; to: NodeId; outgoing: string; incoming: string }[];

function position(row: number): CSSProperties {
  return { "--graph-row": row + "%" } as CSSProperties;
}

export function LandingImages() {
  const [selected, setSelected] = useState<NodeId>("environment");
  const buttons = useRef<Partial<Record<NodeId, HTMLButtonElement | null>>>({});
  const reducedMotion = useReducedMotion();
  const active = nodes[selected];
  const relationships = edges
    .filter(({ from, to }) => from === selected || to === selected)
    .map(({ from, to, incoming, outgoing }) => from === selected
      ? { id: to, label: outgoing }
      : { id: from, label: incoming });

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
        <div className="graph-toolbar flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 md:px-6">
          <div className="flex items-center gap-3">
            <span className="graph-icon tone-environment" aria-hidden="true"><IconRelationManyToMany size={21} /></span>
            <div>
              <p className="font-mono text-[10px] tracking-widest text-muted-foreground uppercase">Example environment</p>
              <h2 id="graph-title" className="mt-0.5 text-base font-semibold sm:text-lg">Environment graph</h2>
            </div>
          </div>
          <span className="graph-preview-label rounded-md border px-2.5 py-1.5 text-xs">
            <span className="me-2 inline-block size-1.5 rounded-full bg-current align-middle" aria-hidden="true" /> Preview
          </span>
        </div>
        <div className="graph-workspace">
          <div className="graph-canvas">
            <div className="graph-edges" aria-hidden="true">
              <div className="graph-edge graph-edge-spine" />
              <div className="graph-edge graph-edge-junction" />
              {edges.map(({ from, to }) => (
                <div key={to} className={"graph-edge tone-" + to} data-column={layout[to].column}
                  style={position(layout[to].row)} data-highlighted={from === selected || to === selected} />
              ))}
            </div>
            {nodeIds.map((id) => {
              const { type, name, Icon } = nodes[id];
              return (
                <button
                  key={id}
                  ref={(button) => { buttons.current[id] = button; }}
                  type="button"
                  className={"graph-node tone-" + id}
                  data-column={layout[id].column}
                  style={position(layout[id].row)}
                  aria-pressed={selected === id}
                  onClick={() => setSelected(id)}
                >
                  <span className="graph-icon" aria-hidden="true"><Icon size={18} stroke={1.75} /></span>
                  <span className="min-w-0"><span className="graph-node-type">{type}</span>{name}</span>
                </button>
              );
            })}
          </div>
          <aside aria-label="Node details" className={"graph-inspector tone-" + selected}>
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <IconLayoutSidebarRight size={17} aria-hidden="true" className="text-primary" /> Details
            </h3>
            <div aria-live="polite" aria-atomic="true">
              <div className="graph-selection">
                <span className="graph-icon" aria-hidden="true"><active.Icon size={18} stroke={1.75} /></span>
                <div>
                  <p className="graph-selection-type">{active.type}</p>
                  <p className="text-lg font-semibold leading-tight">{active.name}</p>
                </div>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{active.description}</p>
              <dl className="graph-facts">
                {Object.entries(active.facts).map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            </div>
            <h4 className="graph-relationships-title">Connections</h4>
            <ul className="graph-relationships">
              {relationships.map(({ id, label }) => (
                <li key={id}>
                  <button type="button" className={"tone-" + id} aria-label={label + ": " + nodes[id].name} onClick={() => {
                    setSelected(id);
                    buttons.current[id]?.focus();
                  }}>
                    <span className="graph-relationship-dot" aria-hidden="true" />
                    <span><small>{label}</small><strong>{nodes[id].name}</strong></span>
                    <IconArrowUpRight size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </motion.section>
    </div>
  );
}
