import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { aipOperations } from "@contracts/domains/projects/aip";
import { Container } from "@/components/container";
import { Button } from "@/components/ui/button";
import { signOutProjects } from "../server/project-auth";
import { renderPublishedRoute, type PlatformRenderers } from "./render-published-route";

const ontologyRoute = "/projects/$projectSlug/ontology";
const componentRoute = "/projects/$projectSlug/components";

export type WorkspaceActions = { save: boolean; verify: boolean; openPr: boolean };

type WorkspaceResult = { ok: true } | { ok: false; status: number; error: string };

export function ProjectWorkspace({ route, projectSlug, result, editor }: {
  route: typeof ontologyRoute | typeof componentRoute;
  projectSlug: string;
  result: WorkspaceResult;
  editor: (actions: WorkspaceActions, configuration: unknown) => ReactNode;
}) {
  const isOntology = route === ontologyRoute;
  const renderer = isOntology ? "ontology-editor" : "component-editor";
  const operationTarget = isOntology ? "ontology-api" : "component-graph-api";
  const operations = isOntology ? {
    save: aipOperations.updateOntologyDraft.id,
    verify: aipOperations.verifyOntology.id,
    openPr: aipOperations.openOntologyPullRequest.id,
  } : {
    save: aipOperations.updateComponentGraphDraft.id,
    verify: aipOperations.verifyComponentGraph.id,
    openPr: aipOperations.openComponentGraphPullRequest.id,
  };
  const renderEditor: NonNullable<PlatformRenderers["component-editor"]> = ({ allowsAction, props }) => result.ok ? editor({
    save: allowsAction("save", operationTarget, operations.save),
    verify: allowsAction("verify", operationTarget, operations.verify),
    openPr: allowsAction("open-pr", operationTarget, operations.openPr),
  }, props) : <p role="alert" className="text-muted-foreground">{result.error}</p>;
  return renderPublishedRoute(route, {
    "project-workspace": ({ slot }) => <Container className="py-9 sm:py-12">{slot("toolbar")}{slot("content")}</Container>,
    "project-toolbar": ({ allowsAction }) => (
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <nav aria-label="Project workspace" className="flex flex-wrap items-center gap-4 text-sm">
          <Link to="/projects" className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">All projects</Link>
          {result.ok && (
            <>
              <Link to={ontologyRoute} params={{ projectSlug }} className="rounded-sm text-muted-foreground hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground">Ontology</Link>
              <Link to={componentRoute} params={{ projectSlug }} className="rounded-sm text-muted-foreground hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground">Components</Link>
            </>
          )}
        </nav>
        {(result.ok || result.status !== 503) && allowsAction("sign-out", "project-auth") && (
          <form method="post" action={signOutProjects.url}><Button type="submit" variant="outline" size="sm">Sign out</Button></form>
        )}
      </div>
    ),
    [renderer]: renderEditor,
  });
}
