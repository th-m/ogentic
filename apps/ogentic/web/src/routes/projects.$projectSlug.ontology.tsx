import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { OntologyEditor } from "@features/projects/edit-ontology/ontology-editor";
import { OntologyRequestError, projectOntologyQueryOptions } from "@features/projects/edit-ontology/ontology-query";
import { appSpec } from "@/app-spec";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/container";
import { redirectToProjectSignIn } from "../project-navigation";
import { signOutProjects } from "../server/project-auth";

export const Route = createFileRoute("/projects/$projectSlug/ontology")({
  staleTime: 0,
  loader: {
    staleReloadMode: "blocking",
    handler: async ({ context: { queryClient }, params: { projectSlug }, location }) => {
      try {
        // Recheck access on navigation even when the browser has a recent copy.
        await queryClient.query({ ...projectOntologyQueryOptions(projectSlug), staleTime: 0 });
        return { ok: true } as const;
      } catch (error) {
        if (!(error instanceof OntologyRequestError)) throw error;
        if (error.status === 401) throw redirectToProjectSignIn(location.pathname);
        if (error.status === 403 || error.status === 404) throw notFound();
        return { ok: false, status: error.status, error: error.message } as const;
      }
    },
  },
  component: ProjectOntologyPage,
});

function ProjectOntologyPage() {
  const result = Route.useLoaderData();
  const { projectSlug } = Route.useParams();

  return (
    <Container className="py-9 sm:py-12">
      <div className="mb-5 flex items-center justify-between gap-4">
        <Link to="/projects" className="rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">All projects</Link>
        {(result.ok || result.status !== 503) && <form method="post" action={signOutProjects.url}><Button type="submit" variant="outline" size="sm">Sign out</Button></form>}
      </div>
      {result.ok
        ? <OntologyEditor key={projectSlug} projectSlug={projectSlug} bindings={appSpec.ontologyBindings} />
        : <p role="alert">{result.error}</p>}
    </Container>
  );
}
