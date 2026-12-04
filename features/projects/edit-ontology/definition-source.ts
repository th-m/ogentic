export type OntologyDefinition = {
  name: string;
  kind: "ENTITY" | "INTERFACE" | "VALUE";
  packageName: string;
  ontologyIri: string;
};

export function definitionPath(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase() + ".proto";
}

export function definitionSource({ name, kind, packageName, ontologyIri }: OntologyDefinition): string {
  const separator = /[/:#]$/.test(ontologyIri) ? "" : ontologyIri.startsWith("urn:") ? ":" : "/";
  const iri = JSON.stringify(`${ontologyIri}${separator}${name}`);

  return `syntax = "proto3";

package ${packageName};

import "ogentic/ontology/v1/options.proto";

option (ogentic.ontology.v1.ontology) = {
  iri: ${JSON.stringify(ontologyIri)}
};

message ${name} {
  option (ogentic.ontology.v1.entity) = {
    iri: ${iri}
    kind: ${kind}
  };
}
`;
}
