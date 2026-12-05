import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconExternalLink } from "@tabler/icons-react";
import { useState } from "react";
import { fromJson, type JsonObject, type JsonValue } from "@bufbuild/protobuf";
import { isJsonValue, isRecord } from "@contracts/domains/projects/aip";
import type { ComponentGraphDeployment, ComponentGraphJob, ComponentGraphOverview } from "@contracts/domains/projects/component-graph";
import type { ComponentEditorConfig } from "@contracts/domains/projects/editor-operations";
import type { EnqueueOntologyJob } from "@contracts/domains/projects/ontology";
import { CapabilityDirection, ProjectGraphSchema, TableOperation } from "@contracts/generated/ogentic/harness/v1/graph_pb";
import { componentTypeDeclaresContract } from "@contracts/harness/component-contract";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Diagnostics } from "../edit-ontology/history";
import { ComponentGraphRequestError, componentGraphQueryOptions, enqueueComponentGraphJob, saveComponentGraphDraft } from "./component-graph-query";
import { GraphBindingChooser } from "./graph-bindings";

type EditorActions = { save: boolean; verify: boolean; openPr: boolean };
type LocalEdit = { version: number; text: string };

const emptyGraph: JsonObject = { nodes: [], relationships: [], dataSchemas: [] };

function draftText(graph: JsonValue | null) {
  return JSON.stringify(graph ?? emptyGraph, null, 2) + "\n";
}

function parseDraft(text: string): JsonObject | null {
  try {
    const json: unknown = JSON.parse(text);
    return isRecord(json) && isJsonValue(json) ? json as JsonObject : null;
  } catch {
    return null;
  }
}

function isPending(job: ComponentGraphJob) {
  return job.status === "queued" || job.status === "running";
}

function hasOpenPr(job: ComponentGraphJob) {
  return !!job.pr_number && !["merged", "closed"].includes(job.pr_state?.toLowerCase() ?? "");
}

function pullRequestLink(repository: string, job: ComponentGraphJob) {
  if (!job.pr_number || !/^[\w.-]+\/[\w.-]+$/.test(repository)) return undefined;
  const link = `https://github.com/${repository}/pull/${job.pr_number}`;
  return job.pr_url?.toLowerCase() === link.toLowerCase() ? link : undefined;
}

function GraphContents({ graph, source, canEdit, onChange }: {
  graph: JsonObject | null;
  source: string;
  canEdit: boolean;
  onChange: (graph: JsonObject) => void;
}) {
  if (!graph) return null;
  let definition;
  try {
    definition = fromJson(ProjectGraphSchema, graph);
  } catch {
    return <p role="status" className="text-sm text-muted-foreground">Resolve the graph fields in the JSON before using the inventory.</p>;
  }
  const { nodes, relationships, dataSchemas, componentTypes, tables } = definition;
  const rawNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const operationLabels: Partial<Record<TableOperation, string>> = {
    [TableOperation.SELECT]: "select",
    [TableOperation.INSERT]: "insert",
    [TableOperation.UPDATE]: "update",
    [TableOperation.DELETE]: "delete",
    [TableOperation.MANAGE]: "manage",
  };

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4 sm:p-5" aria-label="Draft graph inventory">
      <h2 className="text-lg font-semibold">Graph inventory</h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Nodes", nodes.length], ["Relationships", relationships.length], ["Schemas", dataSchemas.length], ["Component types", componentTypes.length]].map(([label, count]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-lg font-medium">{count}</dd>
          </div>
        ))}
      </dl>
      {!!nodes.length && <ul className="max-h-60 divide-y overflow-auto border-t text-sm">
        {nodes.map((node, index) => {
          const rawNode = rawNodes[index];
          const writableNode = canEdit && isRecord(rawNode) ? rawNode : undefined;
          const type = componentTypes.find(({ id, version }) => id === node.componentType?.id && version === node.componentType?.version);
          const inherited = type && componentTypeDeclaresContract(type) ? type : undefined;
          const inputs = inherited?.inputPorts ?? node.inputs;
          const outputs = inherited?.outputPorts ?? node.outputs;
          const capabilities = inherited?.capabilities ?? node.capabilities;
          const update = (updated: JsonObject) => onChange({ ...graph, nodes: rawNodes.map((current, offset) => offset === index ? updated : current) });
          return <li key={`${node.id}/${index}`} className="py-2">
            <details>
              <summary className="cursor-pointer">
                {node.name || `Node ${index + 1}`}
                <span className="ml-2 text-xs text-muted-foreground">{node.layer.case}{node.id && <> · <code>{node.id}</code></>}</span>
              </summary>
              <div className="mt-1 ml-4 space-y-1 text-xs text-muted-foreground">
                {writableNode ? <div className="grid gap-2 py-2 sm:grid-cols-2">
                  <label className="grid gap-1">Name
                    <Input value={node.name} onChange={(event) => update({ ...writableNode, name: event.target.value })} />
                  </label>
                  <label className="grid gap-1">Repository source path
                    <Input value={node.sourceFile?.path ?? ""} onChange={(event) => {
                      const { sourceFile, source_file, ...fields } = writableNode;
                      const spelledSource = sourceFile ?? source_file;
                      const metadata = isRecord(spelledSource) ? spelledSource : {};
                      update(event.target.value ? { ...fields, sourceFile: { ...metadata, path: event.target.value } } : fields);
                    }} />
                  </label>
                </div> : node.sourceFile?.path && <p>Source <code className="break-all">{node.sourceFile.path}</code></p>}
                {node.componentType && <p>Type <code>{node.componentType.id}@{node.componentType.version}</code></p>}
                {[...inputs.map((port) => ({ port, direction: "Input" })), ...outputs.map((port) => ({ port, direction: "Output" }))]
                  .map(({ port, direction }, index) => (
                    <p key={`${direction}/${port.id}/${index}`}>{direction} <code>{port.id}</code> · <code>{port.schemaId}</code></p>
                  ))}
                {node.tableUses.map((use, index) => {
                  const table = tables.find((definition) => definition.id === use.tableId);
                  const name = table ? `${table.schema}.${table.name}` : use.tableId;
                  const operations = use.operations.flatMap((operation) => operationLabels[operation] ?? []);
                  return <p key={`${use.tableId}/${index}`}>Table <code>{name}</code>{operations.length > 0 && ` · ${operations.join(", ")}`}</p>;
                })}
                {capabilities.map((capability, index) => <p key={`${capability.id}/${index}`}>
                  {capability.direction === CapabilityDirection.REQUIRE ? "Requires" : "Offers"} <code>{capability.id}</code>
                  {capability.contractId && <> · <code>{capability.contractId}@{capability.contractVersion}</code></>}
                  {capability.protocol && ` · ${capability.protocol}`}
                </p>)}
              </div>
            </details>
          </li>;
        })}
      </ul>}
      {!!relationships.length && <details className="text-sm">
        <summary className="cursor-pointer">Connections</summary>
        <ul className="mt-2 max-h-48 divide-y overflow-auto">
          {relationships.map((relation, index) => (
            <li key={`${relation.id}/${index}`} className="break-all py-2 text-xs text-muted-foreground">
              <code>{relation.sourceId}</code> → <code>{relation.targetId}</code>{relation.id && <> · <code>{relation.id}</code></>}
              {relation.kind.case === "bindsCapability" && <p className="mt-1">
                Environment <code>{relation.kind.value.environmentId}</code> · Requires <code>{relation.kind.value.requirementId}</code> · Offered <code>{relation.kind.value.offerId}</code>
              </p>}
            </li>
          ))}
        </ul>
      </details>}
      <GraphBindingChooser graph={graph} definition={definition} source={source} canEdit={canEdit} onChange={onChange} />
    </div>
  );
}

function GraphHistory({ data }: { data: ComponentGraphOverview }) {
  const componentRevisions = data.component_revisions.flatMap((revision) => {
    if (!isRecord(revision) || typeof revision.id !== "string" || typeof revision.version !== "string") return [];
    return [{ id: revision.id, version: revision.version, definition: revision.definition }];
  });
  return (
    <section aria-labelledby="component-graph-history" className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <h2 id="component-graph-history" className="text-lg font-semibold">History</h2>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <h3 className="text-sm font-medium">Operations</h3>
          {data.jobs.length ? <ul className="max-h-64 divide-y overflow-auto text-sm">
            {data.jobs.map((job) => {
              const link = pullRequestLink(data.project.repository, job);
              return <li key={job.id} className="space-y-1 py-2">
                <p>{job.kind === "verify" ? "Verification" : "Pull request"} · {job.status}</p>
                <p className="text-xs text-muted-foreground">Draft {job.draft_version}{job.checks_state ? ` · Checks ${job.checks_state}` : ""}</p>
                {link && <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline">PR #{job.pr_number}<IconExternalLink size={14} aria-hidden="true" /></a>}
                {job.error && <p className="text-xs text-destructive">{job.error}</p>}
                {!!job.report?.diagnostics.length && <details><summary className="cursor-pointer text-xs text-muted-foreground">Diagnostics ({job.report.diagnostics.length})</summary><Diagnostics items={job.report.diagnostics} /></details>}
              </li>;
            })}
          </ul> : <p className="mt-2 text-sm text-muted-foreground">No operations yet.</p>}
        </div>
        <div>
          <h3 className="text-sm font-medium">Verified revisions</h3>
          {data.revisions.length ? <ul className="max-h-64 divide-y overflow-auto text-sm">
            {data.revisions.map((revision) => <li key={revision.id} className="py-2">Draft {revision.draft_version} · <code title={revision.digest}>{revision.digest.slice(0, 12)}</code></li>)}
          </ul> : <p className="mt-2 text-sm text-muted-foreground">No verified revisions yet.</p>}
        </div>
        <div>
          <h3 className="text-sm font-medium">Published revisions</h3>
          {data.releases.length ? <ul className="max-h-64 divide-y overflow-auto text-sm">
            {data.releases.map((release) => <li key={`${release.revision_id}/${release.commit_sha}`} className="py-2"><code title={release.commit_sha}>{release.commit_sha.slice(0, 12)}</code></li>)}
          </ul> : <p className="mt-2 text-sm text-muted-foreground">No published revisions yet.</p>}
        </div>
        <div>
          <h3 className="text-sm font-medium">Component revisions</h3>
          {componentRevisions.length ? <ul className="max-h-64 divide-y overflow-auto text-sm">
            {componentRevisions.map(({ id, version, definition }) => <li key={`${id}@${version}`} className="py-2">
              <details>
                <summary className="cursor-pointer break-all"><code>{id}@{version}</code></summary>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 text-xs">{JSON.stringify(definition, null, 2)}</pre>
              </details>
            </li>)}
          </ul> : <p className="mt-2 text-sm text-muted-foreground">No component revisions yet.</p>}
        </div>
      </div>
    </section>
  );
}

function DeploymentState({ deployments }: { deployments: ComponentGraphDeployment[] }) {
  const current = new Map<string, ComponentGraphDeployment>();
  for (const deployment of deployments) {
    const previous = current.get(deployment.environment);
    if (!previous || Date.parse(deployment.activated_at) > Date.parse(previous.activated_at)) {
      current.set(deployment.environment, deployment);
    }
  }
  return (
    <section aria-labelledby="component-graph-deployments" className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
      <h2 id="component-graph-deployments" className="text-lg font-semibold">Active deployments</h2>
      {current.size ? <ul className="divide-y text-sm">
        {[...current.values()].map(({ environment, revision_id, commit_sha, activated_at, action }) => (
          <li key={environment} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
            <p className="font-medium">{environment}{action === "rollback" && <span className="ml-2 text-xs text-muted-foreground">Rolled back</span>}</p>
            <p className="text-xs text-muted-foreground">
              Revision <code title={revision_id}>{revision_id.slice(0, 12)}</code> · Commit <code title={commit_sha}>{commit_sha.slice(0, 12)}</code> · <time dateTime={activated_at}>{activated_at}</time>
            </p>
          </li>
        ))}
      </ul> : <p className="text-sm text-muted-foreground">No active deployments yet.</p>}
    </section>
  );
}

export function ComponentEditor({ projectSlug, actions, configuration }: {
  projectSlug: string;
  actions: EditorActions;
  configuration: ComponentEditorConfig;
}) {
  const client = useQueryClient();
  const options = componentGraphQueryOptions(projectSlug);
  const query = useQuery({
    ...options,
    refetchInterval: (entry) => entry.state.data?.jobs.some((job) => isPending(job) || hasOpenPr(job)) ? configuration.pollIntervalMs : false,
  });
  const [localEdit, setLocalEdit] = useState<LocalEdit | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: options.queryKey });
  const showFailure = (error: Error) => {
    setProblem(error.message);
    if (error instanceof ComponentGraphRequestError && error.status === 409) void refresh();
  };

  const save = useMutation({
    mutationFn: ({ graph, version }: { graph: JsonObject; version: number }) => saveComponentGraphDraft(projectSlug, graph, version),
    onSuccess: async (draft) => {
      client.setQueryData<ComponentGraphOverview>(options.queryKey, (current) => current && { ...current, draft });
      setLocalEdit(null);
      setNotice("Draft saved.");
      await refresh();
    },
    onError: showFailure,
  });
  const enqueue = useMutation({
    mutationFn: (job: EnqueueOntologyJob) => enqueueComponentGraphJob(projectSlug, job),
    onSuccess: async (_, job) => {
      setNotice(job.kind === "verify" ? "Verification queued." : "Pull request queued.");
      await refresh();
    },
    onError: showFailure,
  });

  const data = query.data;
  if (query.error || !data) return <p role={query.error ? "alert" : "status"}>{query.error?.message ?? "Loading components…"}</p>;
  const saved = draftText(data.draft.graph);
  const text = localEdit?.text ?? saved;
  const graph = parseDraft(text);
  const dirty = text !== saved || (data.draft.graph === null && localEdit !== null);
  const stale = dirty && localEdit?.version !== data.draft.version;
  const writeRole = data.role === "editor" || data.role === "maintainer";
  const pending = save.isPending || enqueue.isPending;
  const busy = data.jobs.some((job) => job.draft_version === data.draft.version && isPending(job));
  const canEdit = writeRole && actions.save && !pending && !stale;
  const verified = data.revisions.find((revision) => revision.draft_version === data.draft.version && revision.report.verified);
  const openPr = data.jobs.some((job) => job.revision_id === verified?.id && hasOpenPr(job));

  function startAction(action: () => void) {
    setNotice(null);
    setProblem(null);
    action();
  }

  return (
    <section aria-label={configuration.label} className="space-y-5">
      <header>
        <h1 className="font-display text-3xl font-semibold">{data.project.name} components</h1>
        <p className="mt-1 text-sm text-muted-foreground">{data.project.repository} · {data.project.base_branch} · {data.role}</p>
        {configuration.description && <p className="mt-1 text-sm text-muted-foreground">{configuration.description}</p>}
      </header>
      <section aria-labelledby="component-graph-draft" className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="component-graph-draft" className="text-lg font-semibold">Component graph draft</h2>
          {data.draft.graph !== null && <p className="text-sm text-muted-foreground">Version {data.draft.version}</p>}
        </div>
        {data.draft.graph === null && !localEdit && configuration.allowRawGraphEditing && <p className="text-sm text-muted-foreground">Add components in the graph JSON to start a draft.</p>}
        <details>
          <summary className="cursor-pointer text-sm font-medium">Graph JSON</summary>
          <Textarea id="component-graph-source" aria-label="Graph JSON" className="mt-2 min-h-72 resize-y font-mono text-sm" value={text} spellCheck={false}
            readOnly={!canEdit || !configuration.allowRawGraphEditing} aria-invalid={!graph ? true : undefined}
            onChange={(event) => setLocalEdit({ version: localEdit?.version ?? data.draft.version, text: event.target.value })} />
        </details>
        {!graph && <p role="alert" className="text-sm text-destructive">Enter a JSON object.</p>}
        {stale && <p role="alert" className="text-sm text-destructive">This draft changed. Load the saved version before making another edit.</p>}
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        {writeRole && <div className="flex flex-wrap gap-2">
          {actions.save && <Button type="button" disabled={!graph || !dirty || pending || stale} onClick={() => startAction(() => {
            if (graph && localEdit) save.mutate({ graph, version: localEdit.version });
          })}>Save draft</Button>}
          {actions.verify && <Button type="button" variant="outline" disabled={data.draft.graph === null || dirty || pending || busy} onClick={() => startAction(() => enqueue.mutate({ kind: "verify", expectedVersion: data.draft.version }))}>Verify draft</Button>}
          {actions.openPr && <Button type="button" variant="outline" disabled={!verified || dirty || pending || busy || openPr} onClick={() => startAction(() => {
            if (verified) enqueue.mutate({ kind: "open_pr", expectedVersion: data.draft.version, revisionId: verified.id });
          })}>Open pull request</Button>}
          {dirty && <Button type="button" variant="ghost" disabled={pending} onClick={() => startAction(() => setLocalEdit(null))}>Load saved draft</Button>}
        </div>}
      </section>
      <GraphContents graph={graph} source={text} canEdit={canEdit}
        onChange={(updated) => setLocalEdit({ version: localEdit?.version ?? data.draft.version, text: draftText(updated) })} />
      <DeploymentState deployments={data.deployments ?? []} />
      <GraphHistory data={data} />
    </section>
  );
}
