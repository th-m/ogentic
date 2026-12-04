import { IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/container";
import {
  ontologyErrorMessage,
  ontologyErrorStatus,
  requireOntologySession,
  validateOntologyProjects,
  validateOntologyResult,
} from "@/lib/ontology-server";
import { signOutProjects } from "./actions";

export default async function ProjectsPage() {
  const client = await requireOntologySession("/projects");
  const result = client ? validateOntologyResult(await client.rpc("ontology_projects"), validateOntologyProjects) : null;
  const projects = result?.data ?? [];
  const status = !result ? 503 : result.error ? ontologyErrorStatus(result.error.code) : result.data ? 200 : 502;

  return (
    <Container className="py-12">
      <div className="mb-8 flex items-center justify-between gap-4">
        <h1 className="font-display text-3xl font-semibold">Projects</h1>
        {client && <form action={signOutProjects}><Button variant="outline" type="submit">Sign out</Button></form>}
      </div>
      {status !== 200 ? <p role="alert" className="text-muted-foreground">{ontologyErrorMessage(status)}</p> : (
        projects.length ? (
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {projects.map((project) => (
              <li key={project.id}>
                <a href={`/projects/${project.slug}/ontology`} className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <span className="min-w-0">
                    <span className="block font-medium">{project.name}</span>
                    <span className="block truncate text-sm text-muted-foreground">{project.repository} · {project.base_branch} · {project.role}</span>
                  </span>
                  <IconArrowRight size={18} aria-hidden="true" className="shrink-0" />
                </a>
              </li>
            ))}
          </ul>
        ) : <p className="text-muted-foreground">You don’t have access to any projects yet.</p>
      )}
    </Container>
  );
}
