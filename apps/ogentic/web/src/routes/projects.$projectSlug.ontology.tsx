import { createFileRoute, notFound } from "@tanstack/react-router";
import { OntologyEditor } from "@features/projects/edit-ontology/ontology-editor";
import { OntologyRequestError, projectOntologyQueryOptions } from "@features/projects/edit-ontology/ontology-query";
import { appSpec } from "@/app-spec";
import { ProjectWorkspace } from "../platform/project-workspace";
import { platformConfigurationSchemas } from "../platform/verified-configurations";
import { redirectToProjectSignIn } from "../project-navigation";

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
  return <ProjectWorkspace route="/projects/$projectSlug/ontology" projectSlug={projectSlug} result={result}
    editor={(actions, props) => <OntologyEditor key={projectSlug} projectSlug={projectSlug} bindings={appSpec.ontologyBindings} actions={actions}
      configuration={platformConfigurationSchemas["ontology-editor-config-v1"].decode(props)} />} />;
}
