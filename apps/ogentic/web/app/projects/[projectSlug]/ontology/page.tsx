import { notFound } from "next/navigation";
import { OntologyEditor } from "@features/projects/edit-ontology/ontology-editor";
import { ontologyProjectSlug } from "@contracts/domains/projects/ontology";
import { appSpec } from "@/app-spec";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/container";
import {
  ontologyErrorMessage,
  ontologyErrorStatus,
  requireOntologySession,
  validateOntologyOverview,
  validateOntologyResult,
} from "@/lib/ontology-server";
import { signOutProjects } from "../../actions";

export default async function ProjectOntologyPage({ params }: {
  params: Promise<{ projectSlug: string }>;
}) {
  const { projectSlug } = await params;
  if (!ontologyProjectSlug.test(projectSlug)) notFound();
  const client = await requireOntologySession(`/projects/${projectSlug}/ontology`);
  const result = client
    ? validateOntologyResult(await client.rpc("ontology_project", { p_slug: projectSlug }), validateOntologyOverview)
    : null;
  const status = !result ? 503 : result.error ? ontologyErrorStatus(result.error.code) : 502;
  if (status === 403 || status === 404) notFound();

  return (
    <Container className="py-9 sm:py-12">
      <div className="mb-5 flex items-center justify-between gap-4">
        <a href="/projects" className="rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">All projects</a>
        {client && <form action={signOutProjects}><Button type="submit" variant="outline" size="sm">Sign out</Button></form>}
      </div>
      {result?.data
        ? <OntologyEditor initial={result.data} bindings={appSpec.ontologyBindings} />
        : <p role="alert">{ontologyErrorMessage(status)}</p>}
    </Container>
  );
}
