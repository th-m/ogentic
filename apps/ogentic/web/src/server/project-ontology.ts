import { createServerFn } from "@tanstack/react-start";
import type { OntologyOverview } from "@contracts/domains/projects/ontology";
import { readProjectMembershipsData, readProjectOntologyData, type OntologyResult } from "./project-ontology.server";

export type ProjectOntologyResult = OntologyResult<OntologyOverview>;

export const readProjectOntology = createServerFn({ method: "GET" })
  .validator((input: { projectSlug: string }) => ({
    projectSlug: typeof input?.projectSlug === "string" ? input.projectSlug : "",
  }))
  .handler(({ data }): Promise<ProjectOntologyResult> => readProjectOntologyData(data.projectSlug));

export const readProjectMemberships = createServerFn({ method: "GET" }).handler(() => readProjectMembershipsData());
