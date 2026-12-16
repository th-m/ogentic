import { createFileRoute, notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { ComponentEditor } from "@features/projects/edit-components/component-editor";
import { ComponentGraphRequestError, componentGraphQueryOptions } from "@features/projects/edit-components/component-graph-query";
import { ApplicationRuns } from "@/components/projects/application-runs";
import { ProjectWorkspace } from "../platform/project-workspace";
import { platformConfigurationSchemas } from "../platform/verified-configurations";
import { redirectToProjectSignIn } from "../project-navigation";
import { applicationRunsEnabled } from "../server/application-runs.server";

const localApplicationRunsAccess = createServerFn({ method: "GET" })
  .validator((input: { project: string }) => typeof input?.project === "string" ? input.project : "")
  .handler(({ data }) => applicationRunsEnabled(getRequest(), data));

export const Route = createFileRoute("/projects/$projectSlug/components")({
  staleTime: 0,
  loader: {
    staleReloadMode: "blocking",
    handler: async ({ context: { queryClient }, params: { projectSlug }, location }) => {
      try {
        const { role, project } = await queryClient.query({ ...componentGraphQueryOptions(projectSlug), staleTime: 0 });
        const runRepository = (role === "editor" || role === "maintainer") &&
          await localApplicationRunsAccess({ data: { project: projectSlug } }) ? project.repository : undefined;
        return { ok: true, runRepository } as const;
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
    editor={(actions, props) => <>
      <ComponentEditor key={projectSlug} projectSlug={projectSlug} actions={actions}
        configuration={platformConfigurationSchemas["component-editor-config-v1"].decode(props)} />
      {result.ok && result.runRepository && <ApplicationRuns key={`${projectSlug}/runs`} project={projectSlug} repository={result.runRepository} />}
    </>} />;
}
