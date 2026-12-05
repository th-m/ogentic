import { createFileRoute, Link } from "@tanstack/react-router";
import { IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/container";
import { redirectToProjectSignIn } from "../project-navigation";
import { signOutProjects } from "../server/project-auth";
import { readProjectMemberships } from "../server/project-ontology";

export const Route = createFileRoute("/projects/")({
  staleTime: 0,
  loader: {
    staleReloadMode: "blocking",
    handler: async () => {
      const result = await readProjectMemberships();
      if (result.status === 401) throw redirectToProjectSignIn("/projects");
      return result;
    },
  },
  component: ProjectsPage,
});

function ProjectsPage() {
  const result = Route.useLoaderData();

  return (
    <Container className="py-12">
      <div className="mb-8 flex items-center justify-between gap-4">
        <h1 className="font-display text-3xl font-semibold">Projects</h1>
        {result.status !== 503 && <form method="post" action={signOutProjects.url}><Button variant="outline" type="submit">Sign out</Button></form>}
      </div>
      {result.status !== 200 ? <p role="alert" className="text-muted-foreground">{result.error}</p> : (
        result.data.length ? (
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {result.data.map((project) => (
              <li key={project.id}>
                <Link to="/projects/$projectSlug/ontology" params={{ projectSlug: project.slug }} className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <span className="min-w-0">
                    <span className="block font-medium">{project.name}</span>
                    <span className="block truncate text-sm text-muted-foreground">{project.repository} · {project.base_branch} · {project.role}</span>
                  </span>
                  <IconArrowRight size={18} aria-hidden="true" className="shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-muted-foreground">You don’t have access to any projects yet.</p>
      )}
    </Container>
  );
}
