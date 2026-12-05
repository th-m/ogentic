import { createFileRoute, Link } from "@tanstack/react-router";
import { IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/container";
import { renderPublishedRoute } from "../platform/render-published-route";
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

  return renderPublishedRoute("/projects/", {
    "projects-page": ({ props, slot, allowsAction }) => (
      <Container className="py-12">
        <div className="mb-8 flex items-center justify-between gap-4">
          <h1 className="font-display text-3xl font-semibold">{props?.label ?? "Projects"}</h1>
          {result.status !== 503 && allowsAction("sign-out", "project-auth") && (
            <form method="post" action={signOutProjects.url}><Button variant="outline" type="submit">Sign out</Button></form>
          )}
        </div>
        {slot("content")}
      </Container>
    ),
    "project-list": () => result.status !== 200 ? <p role="alert" className="text-muted-foreground">{result.error}</p> : (
      result.data.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {result.data.map((project) => (
            <li key={project.id} className="flex items-center">
              <Link to="/projects/$projectSlug/ontology" params={{ projectSlug: project.slug }} className="flex min-w-0 flex-1 items-center justify-between gap-3 px-5 py-4 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <span className="min-w-0">
                  <span className="block font-medium">{project.name}</span>
                  <span className="block truncate text-sm text-muted-foreground">{project.repository} · {project.base_branch} · {project.role}</span>
                </span>
                <IconArrowRight size={18} aria-hidden="true" className="shrink-0" />
              </Link>
              <Button asChild size="sm" variant="outline" className="mr-5"><Link to="/projects/$projectSlug/components" params={{ projectSlug: project.slug }}>Components</Link></Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-muted-foreground">You don’t have access to any projects yet.</p>
    ),
  });
}
