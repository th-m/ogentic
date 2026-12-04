import { IconExternalLink } from "@tabler/icons-react";
import type { AppOntologyBinding } from "@contracts/domains/projects/api-components";
import type { OntologyChange, OntologyDiagnostic, OntologyJob, OntologyOverview } from "@contracts/domains/projects/ontology";
import { Button } from "@/components/ui/button";

export function isPendingJob(job: OntologyJob): boolean {
  return job.status === "queued" || job.status === "running";
}

export function hasOpenPullRequest(job: OntologyJob): boolean {
  return !!job.pr_number && !["closed", "merged"].includes(job.pr_state?.toLowerCase() ?? "");
}

function timestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function pullRequestLink(job: OntologyJob, repository: string): string | null {
  if (!job.pr_url || !job.pr_number || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository)) return null;
  const expected = `https://github.com/${repository}/pull/${job.pr_number}`;
  return job.pr_url.toLowerCase() === expected.toLowerCase() ? expected : null;
}

export function BindingList({ entityIri, bindings }: { entityIri: string; bindings: readonly AppOntologyBinding[] }) {
  const consumers = bindings.filter((binding) => binding.entityIri === entityIri);
  if (!consumers.length) return null;
  return (
    <details className="mt-1 text-xs text-muted-foreground">
      <summary className="cursor-pointer">Ogentic bindings ({consumers.length})</summary>
      <ul className="mt-2 space-y-1">
        {consumers.map(({ layer, module }) => <li key={`${layer}/${module}`} className="break-all">
          {layer} · <code>{module}</code>
        </li>)}
      </ul>
    </details>
  );
}

export function ChangeImpact({ changes, bindings }: { changes: OntologyChange[]; bindings: readonly AppOntologyBinding[] }) {
  return (
    <div className="mt-4 border-t pt-4">
      <h3 className="text-sm font-medium">Changes since Git base</h3>
      <ul className="mt-2 max-h-48 divide-y overflow-y-auto text-sm">
        {changes.map(({ entityIri, name, kind, category }) => (
          <li key={entityIri} className="space-y-1 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <span className="break-all">{name}</span>
              <span className={category === "breaking" ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
                {kind} · {category}
              </span>
            </div>
            <p className="break-all font-mono text-xs text-muted-foreground">{entityIri}</p>
            <BindingList entityIri={entityIri} bindings={bindings} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Diagnostics({ items, onJump, pathExists }: {
  items: OntologyDiagnostic[];
  onJump?: (path: string, line: number) => void;
  pathExists?: (path: string) => boolean;
}) {
  return (
    <ul className="space-y-3">
      {items.map(({ code, severity, message, path, line }, index) => {
        const location = path && line !== null ? `${path}:${line}` : path;
        return (
          <li key={`${code}/${index}`} className="rounded-md border p-3 text-sm">
            <p className={severity === "error" ? "font-medium text-destructive" : "font-medium text-foreground"}>
              {severity} · {code}
            </p>
            <p className="mt-1 break-words">{message}</p>
            {path && line !== null && onJump && pathExists?.(path) ? (
              <Button variant="link" size="sm" className="h-auto max-w-full p-0 font-mono text-xs" onClick={() => onJump(path, line)}>
                <span className="truncate">{location}</span>
              </Button>
            ) : location && <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{location}</p>}
          </li>
        );
      })}
    </ul>
  );
}

export function OntologyHistory({ overview }: { overview: OntologyOverview }) {
  return (
    <section aria-labelledby="ontology-history" className="rounded-xl border bg-card p-4 sm:p-5">
      <h2 id="ontology-history" className="text-lg font-semibold">History</h2>
      <div className="mt-4 grid gap-5 md:grid-cols-3">
        <div>
          <h3 className="text-sm font-medium">Jobs</h3>
          {overview.jobs.length ? (
            <ul className="mt-2 max-h-72 divide-y overflow-y-auto text-sm">
              {overview.jobs.map((job) => {
                const link = pullRequestLink(job, overview.project.repository);
                return (
                  <li key={job.id} className="py-2">
                    <p>{job.kind === "verify" ? "Verification" : "Pull request"} · Draft {job.draft_version} · {job.status}</p>
                    <p className="text-xs text-muted-foreground">{timestamp(job.updated_at)}</p>
                    {link && <a className="inline-flex items-center gap-1 text-primary underline" href={link} target="_blank" rel="noreferrer">
                      PR #{job.pr_number} <IconExternalLink size={13} aria-hidden="true" />
                    </a>}
                    {(job.pr_state || job.checks_state) && <p className="text-xs text-muted-foreground">
                      {[job.pr_state, job.checks_state && `Checks ${job.checks_state}`].filter(Boolean).join(" · ")}
                    </p>}
                    {job.error && <p className="mt-1 break-words text-xs text-destructive">{job.error}</p>}
                    {!!job.report?.diagnostics.length && <details className="mt-1">
                      <summary className="cursor-pointer text-muted-foreground">Diagnostics ({job.report.diagnostics.length})</summary>
                      <div className="pt-2"><Diagnostics items={job.report.diagnostics} /></div>
                    </details>}
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">No jobs yet.</p>}
        </div>
        <div>
          <h3 className="text-sm font-medium">Verified revisions</h3>
          {overview.revisions.length ? (
            <ul className="mt-2 max-h-72 divide-y overflow-y-auto text-sm">
              {overview.revisions.map((revision) => (
                <li key={revision.id} className="py-2">
                  <p>Draft {revision.draft_version} · <code title={revision.digest}>{revision.digest.slice(0, 12)}</code></p>
                  <p className="text-xs text-muted-foreground">Base <code title={revision.base_sha}>{revision.base_sha.slice(0, 12)}</code> · {timestamp(revision.created_at)}</p>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">No verified revisions yet.</p>}
        </div>
        <div>
          <h3 className="text-sm font-medium">Deployed revisions</h3>
          {overview.releases.length ? (
            <ul className="mt-2 max-h-72 divide-y overflow-y-auto text-sm">
              {overview.releases.map((release) => (
                <li key={`${release.environment}/${release.revision_id}/${release.commit_sha}`} className="py-2">
                  <p>{release.environment} · <code title={release.commit_sha}>{release.commit_sha.slice(0, 12)}</code></p>
                  <p className="text-xs text-muted-foreground">{timestamp(release.deployed_at)}</p>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">No deployments yet.</p>}
        </div>
      </div>
    </section>
  );
}
