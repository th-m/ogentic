import adapters from "../../platform-adapters.generated.json";
import type { ProjectResourceKind } from "../../../../../contracts/domains/projects/aip.ts";
import { platformConfigurationSchemas } from "./verified-configurations.ts";

export function publishedHomepageReaderConfiguration() {
  return platformConfigurationSchemas["homepage-reader-config-v1"].decode(adapters.homepageReader);
}

export function publishedEditorApiConfiguration(kind: ProjectResourceKind) {
  return kind === "ontology"
    ? platformConfigurationSchemas["ontology-api-config-v1"].decode(adapters.ontologyApi)
    : platformConfigurationSchemas["component-graph-api-config-v1"].decode(adapters.componentGraphApi);
}
