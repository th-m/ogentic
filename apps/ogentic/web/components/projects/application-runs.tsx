import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { runAipEffect } from "@contracts/domains/projects/aip";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { requestResource } from "@/lib/aip-client";
import { applicationRunIntentLimit, decodeApplicationRun, decodeApplicationRuns, type ApplicationRun } from "@/lib/application-runs";

function RunDetails({ run }: { run: ApplicationRun }) {
  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 break-words text-sm font-medium">{run.intent}</h3>
        <p className="rounded-full border px-2 py-0.5 text-xs capitalize">{run.status.replace(/[-_]/g, " ")}</p>
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
        {[
          ["Run ID", run.id], ["Base commit", run.base], ["Graph digest", run.graphDigest],
          ["Branch", run.branch], ["Run commit", run.commit],
          ["Preview SHA-256", run.artifact],
        ].map(([label, value]) => value && (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-all font-mono">{value}</dd>
          </div>
        ))}
        <div>
          <dt className="text-muted-foreground">Updated</dt>
          <dd><time dateTime={run.updatedAt}>{run.updatedAt}</time></dd>
        </div>
      </dl>
      {!!run.paths?.length && <details className="text-xs">
        <summary className="cursor-pointer">Files written ({run.paths.length})</summary>
        <ul className="mt-2 break-all font-mono">{run.paths.map(path => <li key={path}>{path}</li>)}</ul>
      </details>}
      {run.checks.length > 0 && <ul aria-label="Run checks" className="flex flex-wrap gap-2 text-xs">
        {run.checks.map(({ name, passed }) => <li key={name} className="rounded-md border px-2 py-1">{name} · {passed ? "Passed" : "Failed"}</li>)}
      </ul>}
      {(run.pr || run.preview) && <div className="flex flex-wrap gap-4 text-sm">
        {run.pr && <a href={run.pr} target="_blank" rel="noreferrer" className="underline underline-offset-4">Pull request</a>}
        {run.preview && <a href={run.preview} target="_blank" rel="noreferrer" className="underline underline-offset-4">Open preview</a>}
      </div>}
    </li>
  );
}

export function ApplicationRuns({ project, repository }: { project: string; repository: string }) {
  const id = useId();
  const client = useQueryClient();
  const path = `/v1/projects/${encodeURIComponent(project)}/applicationRuns`;
  const queryKey = ["application-runs", project, repository] as const;
  const runs = useQuery({
    queryKey,
    queryFn: ({ signal }) => runAipEffect(requestResource(path, (value) => decodeApplicationRuns(value, project, repository)), signal),
    retry: false,
    refetchInterval: (query) => query.state.data?.some(({ status }) => status === "queued" || status === "running") ? 4000 : false,
  });
  const start = useMutation({
    mutationFn: (intent: string) => runAipEffect(requestResource(path, (value) => decodeApplicationRun(value, project, repository), {
      method: "POST", body: { intent },
    })),
    onSuccess: (run) => {
      client.setQueryData<ApplicationRun[]>(queryKey, (current) => [run, ...(current ?? []).filter(({ id }) => id !== run.id)]);
      void client.invalidateQueries({ queryKey });
    },
  });
  const form = useForm({
    defaultValues: { intent: "" },
    onSubmit: ({ value, formApi }) => start.mutate(value.intent.trim(), { onSuccess: () => formApi.reset() }),
  });

  return (
    <section aria-labelledby={`${id}-title`} className="mt-6 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${id}-title`} className="text-lg font-semibold">Local application runs</h2>
        <Button type="button" variant="outline" size="sm" disabled={runs.isFetching} onClick={() => void runs.refetch()}>Refresh runs</Button>
      </div>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}>
        <form.Field name="intent" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : "Describe the intended change." }}>
          {(field) => (
            <div className="space-y-2">
              <label htmlFor={`${id}-intent`} className="text-sm font-medium">Application intent</label>
              <Textarea id={`${id}-intent`} value={field.state.value} required disabled={start.isPending}
                maxLength={applicationRunIntentLimit} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur}
                aria-invalid={!!field.state.meta.errors.length} aria-describedby={field.state.meta.errors.length ? `${id}-error` : undefined} />
              {!!field.state.meta.errors.length && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{field.state.meta.errors[0]}</p>}
            </div>
          )}
        </form.Field>
        <Button type="submit" size="sm" disabled={start.isPending}>{start.isPending ? "Starting run…" : "Start local run"}</Button>
        {start.error && <p role="alert" className="text-sm text-destructive">{start.error.message}</p>}
        {start.isSuccess && <p role="status" className="text-sm text-muted-foreground">Run queued.</p>}
      </form>
      {runs.error && <p role="alert" className="text-sm text-destructive">{runs.error.message}</p>}
      {runs.isPending && <p role="status" className="text-sm text-muted-foreground">Loading runs…</p>}
      {runs.data?.length === 0 && <p className="text-sm text-muted-foreground">No local runs for this project.</p>}
      {!!runs.data?.length && <ul aria-label="Application runs" className="divide-y">{runs.data.map((run) => <RunDetails key={run.id} run={run} />)}</ul>}
    </section>
  );
}
