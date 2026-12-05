import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import type { AipReply } from "@contracts/domains/projects/aip";
import type { ComponentGraphOverview } from "@contracts/domains/projects/component-graph";
import type { OntologyOverview } from "@contracts/domains/projects/ontology";
import { aipReply } from "./aip.server";
import { readComponentGraph, readOntology, readProjectMembershipsData } from "./project-ontology.server";

const projectInput = (input: { projectSlug: string }) => ({
  projectSlug: typeof input?.projectSlug === "string" ? input.projectSlug : "",
});

export const readProjectOntology = createServerFn({ method: "GET" })
  .validator(projectInput)
  .handler(({ data }): Promise<AipReply<OntologyOverview>> => aipReply(readOntology(data.projectSlug), getRequest().signal));

export const readProjectComponentGraph = createServerFn({ method: "GET" })
  .validator(projectInput)
  .handler(({ data }): Promise<AipReply<ComponentGraphOverview>> => aipReply(readComponentGraph(data.projectSlug), getRequest().signal));

export const readProjectMemberships = createServerFn({ method: "GET" }).handler(() => readProjectMembershipsData());
