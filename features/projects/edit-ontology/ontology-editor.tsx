"use client";

import { useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { IconCheck, IconFileCode, IconGitPullRequest, IconPlus } from "@tabler/icons-react";
import { useRef, useState } from "react";
import type { AppOntologyBinding } from "@contracts/domains/projects/api-components";
import type { OntologyEditorConfig } from "@contracts/domains/projects/editor-operations";
import type {
  EnqueueOntologyJob,
  OntologyFiles,
  OntologyOverview,
  SaveOntologyDraft,
} from "@contracts/domains/projects/ontology";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DefinitionForm } from "./definition-form";
import { definitionPath, definitionSource, type OntologyDefinition } from "./definition-source";
import { FileNameForm } from "./file-name-form";
import { BindingList, ChangeImpact, Diagnostics, hasOpenPullRequest, isPendingJob, OntologyHistory } from "./history";
import { enqueueOntologyJob, OntologyRequestError, projectOntologyQueryOptions, saveOntologyDraft } from "./ontology-query";

function matchFiles(left: OntologyFiles, right: OntologyFiles): boolean {
  const paths = Object.keys(left);
  return paths.length === Object.keys(right).length && paths.every((path) => left[path] === right[path]);
}

function sourcePath(path: string): string {
  return path.replace(/^(\.\/)?schema\//, "");
}

function lineOffset(source: string, line: number): number {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const next = source.indexOf("\n", offset);
    if (next === -1) return source.length;
    offset = next + 1;
  }
  return offset;
}

type OntologyEditorProps = {
  projectSlug: string;
  bindings: readonly AppOntologyBinding[];
  actions: { save: boolean; verify: boolean; openPr: boolean };
  configuration: OntologyEditorConfig;
};

export function OntologyEditor(props: OntologyEditorProps) {
  const query = useQuery({
    ...projectOntologyQueryOptions(props.projectSlug),
    refetchInterval: (queryState) => {
      const jobs = queryState.state.data?.jobs ?? [];
      if (jobs.some(isPendingJob)) return props.configuration.jobPollIntervalMs;
      return jobs.some(hasOpenPullRequest) ? props.configuration.pullRequestPollIntervalMs : false;
    },
  });
  if (!query.data) return <p role={query.error ? "alert" : "status"}>{query.error?.message ?? "Loading ontology…"}</p>;
  return <OntologyEditorContent {...props} overview={query.data} queryError={query.error} isRefreshing={query.isFetching} />;
}

function OntologyEditorContent({ projectSlug, bindings, actions, configuration, overview, queryError, isRefreshing }: OntologyEditorProps & {
  overview: OntologyOverview;
  queryError: Error | null;
  isRefreshing: boolean;
}) {
  const router = useRouter();
  const params = { projectSlug };
  const { queryKey } = projectOntologyQueryOptions(projectSlug);
  const queryClient = useQueryClient();
  const canWrite = overview.role !== "viewer";
  const canEdit = canWrite && actions.save;
  const [loadedDraft, setLoadedDraft] = useState(overview.draft);
  const [selectedPath, setSelectedPath] = useState(Object.keys(overview.draft.files).sort()[0]);
  const [fileAction, setFileAction] = useState<"add" | "rename" | "definition" | null>(null);
  const [lastDefinition, setLastDefinition] = useState<OntologyDefinition>();
  const [savedNotice, setSavedNotice] = useState<string>();
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey });
  const save = useMutation({
    mutationFn: ({ expectedVersion, ...body }: SaveOntologyDraft & { expectedVersion: number }) =>
      saveOntologyDraft(projectSlug, body, expectedVersion),
    retry: false,
    onSuccess: (draft) => {
      setLoadedDraft(draft);
      form.reset({ files: draft.files });
      queryClient.setQueryData<OntologyOverview>(queryKey, (current) =>
        current && current.draft.version <= draft.version ? { ...current, draft } : current);
      setSavedNotice(`Draft ${draft.version} saved.`);
      void invalidate();
    },
    onError: () => void invalidate(),
  });
  const enqueue = useMutation({
    mutationFn: (body: EnqueueOntologyJob) => enqueueOntologyJob(projectSlug, body),
    retry: false,
    onSuccess: (job) => {
      queryClient.setQueryData<OntologyOverview>(queryKey, (current) => current && ({
        ...current,
        jobs: [job, ...current.jobs.filter((other) => other.id !== job.id)],
      }));
      void invalidate();
    },
    onError: () => void invalidate(),
  });
  const form = useForm({
    defaultValues: { files: loadedDraft.files },
    onSubmit: ({ value }) => {
      if (!canEdit) return;
      setSavedNotice(undefined);
      enqueue.reset();
      save.mutate({ expectedVersion: loadedDraft.version, files: value.files });
    },
  });
  const files = useStore(form.store, (state) => state.values.files);
  const paths = Object.keys(files).sort();
  const path = selectedPath && Object.hasOwn(files, selectedPath) ? selectedPath : paths[0];
  const dirty = !matchFiles(loadedDraft.files, files);
  const stale = loadedDraft.version !== overview.draft.version;
  const busy = save.isPending || enqueue.isPending;
  const activeVersion = overview.draft.version;
  const verificationJob = overview.jobs.find((job) => job.kind === "verify" && job.draft_version === activeVersion);
  const revision = overview.revisions.find((item) => item.draft_version === activeVersion);
  const needsVerification = !revision || (verificationJob && verificationJob.status !== "succeeded");
  const revisionPR = overview.jobs.find((job) => job.kind === "open_pr" && job.revision_id === revision?.id);
  const report = verificationJob ? verificationJob.report : revision?.report;
  const changedEntities = new Set(report?.changes?.map((change) => change.entityIri));
  const ontologyIri = report?.manifest?.ontologyIri ?? overview.revisions[0]?.report.manifest?.ontologyIri;
  const ready = canWrite && activeVersion > 0 && !busy && !dirty && !stale;
  const feedback = save.error ?? enqueue.error ?? queryError;

  function updateFiles(next: OntologyFiles) {
    setSavedNotice(undefined);
    form.setFieldValue("files", next);
  }

  function reloadDraft() {
    form.reset({ files: overview.draft.files });
    setLoadedDraft(overview.draft);
    setFileAction(null);
    setSavedNotice(undefined);
    save.reset();
    enqueue.reset();
  }

  function confirmName(name: string) {
    if (fileAction === "rename" && path) {
      const next = { ...files };
      delete next[path];
      next[name] = files[path];
      updateFiles(next);
    } else {
      const contents = name.endsWith(".proto") ? 'syntax = "proto3";\n\n' : "";
      updateFiles({ ...files, [name]: contents });
    }
    setSelectedPath(name);
    setFileAction(null);
  }

  function deleteFile() {
    if (!path) return;
    const next = { ...files };
    delete next[path];
    updateFiles(next);
    setFileAction(null);
  }

  function addDefinition(definition: OntologyDefinition) {
    const nextPath = definitionPath(definition.name);
    updateFiles({ ...files, [nextPath]: definitionSource(definition) });
    setLastDefinition(definition);
    setSelectedPath(nextPath);
    setFileAction(null);
  }

  function jumpToLine(filePath: string, line: number) {
    const target = sourcePath(filePath);
    setSelectedPath(target);
    requestAnimationFrame(() => {
      const editor = editorRef.current;
      const offset = lineOffset(files[target], line);
      editor?.focus();
      editor?.setSelectionRange(offset, offset);
    });
  }

  if ([save.error, enqueue.error, queryError].some((error) => error instanceof OntologyRequestError && error.status === 401)) {
    const next = router.buildLocation({ to: "/projects/$projectSlug/ontology", params }).pathname;
    return <p role="alert">Your session expired. <Link className="text-primary underline" to="/projects/sign-in" search={{ next }}>Sign in again</Link></p>;
  }
  if (queryError instanceof OntologyRequestError && [403, 404].includes(queryError.status)) {
    return <p role="alert">This project is no longer available.</p>;
  }

  return (
    <section aria-label={configuration.label} className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b pb-5">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{overview.project.name}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold">Ontology</h1>
          <p className="mt-1 text-sm text-muted-foreground">{overview.project.repository} · {overview.project.base_branch}</p>
          {configuration.description && <p className="mt-1 text-sm text-muted-foreground">{configuration.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void invalidate()} disabled={isRefreshing}>Refresh</Button>
          {canWrite && actions.verify && (
              <Button variant="outline" disabled={!ready || !!verificationJob && isPendingJob(verificationJob)}
                onClick={() => enqueue.mutate({ kind: "verify", expectedVersion: activeVersion })}>
                <IconCheck aria-hidden="true" /> Verify draft
              </Button>
          )}
          {canWrite && actions.openPr && (
              <Button disabled={!ready || needsVerification || !!revisionPR && (isPendingJob(revisionPR) || revisionPR.status === "succeeded")}
                onClick={() => revision && enqueue.mutate({ kind: "open_pr", expectedVersion: activeVersion, revisionId: revision.id })}>
                <IconGitPullRequest aria-hidden="true" /> Open pull request
              </Button>
          )}
        </div>
      </header>

      {feedback && <p role="alert" className="rounded-md border border-destructive/50 p-3 text-sm text-destructive">{feedback.message}</p>}
      {stale && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-secondary p-3 text-sm">
        <p role="status">Draft {activeVersion} is available. You’re viewing {loadedDraft.version ? `draft ${loadedDraft.version}` : "a new draft"}.</p>
        <Button size="sm" variant="outline" disabled={busy} onClick={reloadDraft}>
          {dirty ? "Discard local edits and reload" : "Load latest draft"}
        </Button>
      </div>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="draft-heading" className="min-w-0 overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div>
              <h2 id="draft-heading" className="text-lg font-semibold">Source files</h2>
              <p role="status" className="text-sm text-muted-foreground">
                {loadedDraft.version ? `Draft ${loadedDraft.version}` : "New draft"}{dirty ? " · Unsaved changes" : canEdit ? "" : " · Read only"}
              </p>
            </div>
            {canEdit && <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={save.isPending || paths.length >= 64} onClick={() => setFileAction("definition")}>
                <IconPlus aria-hidden="true" /> Add definition
              </Button>
              <Button size="sm" variant="ghost" disabled={save.isPending || paths.length >= 64} onClick={() => setFileAction("add")}>Add file</Button>
            </div>}
          </div>
          <div className="grid min-h-76 divide-y sm:grid-cols-[minmax(9rem,1fr)_minmax(0,3fr)] sm:divide-x sm:divide-y-0">
            <div className="min-w-0 space-y-3 p-3">
              {paths.length > 0 && <ul className="max-h-72 space-y-1 overflow-auto sm:max-h-108">
                {paths.map((name) => <li key={name}>
                  <Button size="sm" variant={name === path ? "secondary" : "ghost"} className="w-full justify-start"
                    aria-pressed={name === path} onClick={() => { setSelectedPath(name); setFileAction(null); }}>
                    <IconFileCode aria-hidden="true" /><span className="truncate" title={name}>{name}</span>
                  </Button>
                </li>)}
              </ul>}
              {(fileAction === "add" || fileAction === "rename") && canEdit && !save.isPending && <FileNameForm
                key={`${fileAction}/${path ?? ""}`} currentName={fileAction === "rename" ? path : null} names={paths}
                onConfirm={confirmName} onCancel={() => setFileAction(null)} />}
            </div>
            <div className="min-w-0 space-y-3 p-3 sm:p-4">
              {fileAction === "definition" && canEdit ? (
                <DefinitionForm paths={paths} onConfirm={addDefinition} onCancel={() => setFileAction(null)}
                  defaults={{ packageName: lastDefinition?.packageName ?? "", ontologyIri: lastDefinition?.ontologyIri ?? ontologyIri ?? "" }} />
              ) : path ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="ontology-source" className="break-all font-mono text-sm">{path}</label>
                    {canEdit && <div className="flex gap-1">
                      <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => setFileAction("rename")}>Rename</Button>
                      <Button size="sm" variant="ghost" disabled={save.isPending} onClick={deleteFile}>Remove</Button>
                    </div>}
                  </div>
                  <Textarea ref={editorRef} id="ontology-source" wrap="off" spellCheck={false} autoCapitalize="off" autoComplete="off"
                    className="min-h-68 resize-y overflow-auto bg-background font-mono leading-relaxed" value={files[path]}
                    readOnly={!canEdit || save.isPending} onChange={(event) => updateFiles({ ...files, [path]: event.target.value })} />
                </>
              ) : <p className="p-3 text-sm text-muted-foreground">{canEdit ? "Add a definition or a .proto file to begin." : "This project has no ontology sources yet."}</p>}
            </div>
          </div>
          {canEdit && <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
            <div className="flex flex-wrap gap-2">
              <Button disabled={!dirty || stale || busy || fileAction !== null} onClick={() => void form.handleSubmit()}>
                {save.isPending ? "Saving…" : "Save draft"}
              </Button>
              {dirty && !stale && <Button variant="ghost" disabled={busy} onClick={reloadDraft}>Discard local edits</Button>}
            </div>
            {savedNotice && <p role="status" className="text-sm text-muted-foreground">{savedNotice}</p>}
          </div>}
        </section>

        <section aria-labelledby="verification-heading" className="min-w-0 rounded-xl border bg-card p-4 sm:p-5">
          <h2 id="verification-heading" className="text-lg font-semibold">Verification</h2>
          <p aria-live="polite" className="mt-1 text-sm text-muted-foreground">
            {verificationJob ? `Draft ${verificationJob.draft_version} · ${verificationJob.status}` : revision ? `Draft ${activeVersion} verified` : "This draft hasn’t been verified."}
          </p>
          {verificationJob?.error && <p className="mt-3 break-words text-sm text-destructive">{verificationJob.error}</p>}
          {!!report?.diagnostics.length && <div className="mt-4 max-h-80 overflow-auto">
            <Diagnostics items={report.diagnostics} onJump={!dirty && !stale ? jumpToLine : undefined}
              pathExists={(filePath) => Object.hasOwn(files, sourcePath(filePath))} />
          </div>}
          {!!report?.changes?.length && <ChangeImpact changes={report.changes} bindings={bindings} />}
          {report?.manifest && report.verified && <div className="mt-4 border-t pt-4">
            <h3 className="text-sm font-medium">Verified entities</h3>
            <ul className="mt-2 max-h-48 divide-y overflow-y-auto text-sm">
              {Object.entries(report.manifest.entities).sort(([left], [right]) => left.localeCompare(right)).map(([iri, entity]) => (
                <li key={iri} className="py-2">
                  <div className="flex items-center justify-between gap-2" title={iri}>
                    <span className="break-all">{entity.name}</span>
                    <code className="shrink-0 text-xs text-muted-foreground" title={entity.compatibilityVersion}>{entity.compatibilityVersion.slice(0, 8)}</code>
                  </div>
                  {!changedEntities.has(iri) && <BindingList entityIri={iri} bindings={bindings} />}
                </li>
              ))}
            </ul>
          </div>}
        </section>
      </div>
      <OntologyHistory overview={overview} />
    </section>
  );
}
