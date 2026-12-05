import { createFileRoute, notFound } from "@tanstack/react-router";
import { ComponentEditor } from "@features/projects/edit-components/component-editor";
import { ComponentGraphRequestError, componentGraphQueryOptions } from "@features/projects/edit-components/component-graph-query";
import { ProjectWorkspace } from "../platform/project-workspace";
import { platformConfigurationSchemas } from "../platform/verified-configurations";
import { redirectToProjectSignIn } from "../project-navigation";

export const Route = createFileRoute("/projects/$projectSlug/components")({
  staleTime: 0,
  loader: {
    staleReloadMode: "blocking",
    handler: async ({ context: { queryClient }, params: { projectSlug }, location }) => {
      try {
        await queryClient.query({ ...componentGraphQueryOptions(projectSlug), staleTime: 0 });
        return { ok: true } as const;
      } catch (error) {
        if (!(error instanceof ComponentGraphRequestError)) throw error;
        if (error.status === 401) throw redirectToProjectSignIn(location.pathname);
        if (error.status === 403 || error.status === 404) throw notFound();
        return { ok: false, status: error.status, error: error.message } as const;
      }
    },
  },
  component: ProjectComponentsPage,
});

function ProjectComponentsPage() {
  const result = Route.useLoaderData();
  const { projectSlug } = Route.useParams();
  return <ProjectWorkspace route="/projects/$projectSlug/components" projectSlug={projectSlug} result={result}
    editor={(actions, props) => <ComponentEditor key={projectSlug} projectSlug={projectSlug} actions={actions}
      configuration={platformConfigurationSchemas["component-editor-config-v1"].decode(props)} />} />;
}
