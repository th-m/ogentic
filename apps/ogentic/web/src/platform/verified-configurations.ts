import {
  decodeComponentConfiguration,
  decodeComponentEditorConfig,
  decodeComponentGraphApiConfig,
  decodeOntologyApiConfig,
  decodeOntologyEditorConfig,
} from "../../../../../ontology/projects/ogentic-projects/generated/types.ts";
import {
  decodeHomepageDataReaderConfiguration,
  decodeHomepagePageConfiguration,
} from "../../../../../ontology/projects/ogentic-homepage/generated/types.ts";

export const homepagePageKey = "home";
export const homepageResourceName = `pages/${homepagePageKey}` as const;

const editorApiDependencies = {
  database: "platform-postgres",
  auth: "project-auth",
  worker: "ontology-worker",
} as const;

function positive(value: number, field: string) {
  if (value < 1) throw new TypeError(`Configuration field ${field} must be positive`);
}

function verifyEditorApiDependencies(configuration: ReturnType<typeof decodeOntologyApiConfig>) {
  for (const field of ["database", "auth", "worker"] as const) {
    if (configuration[field] !== editorApiDependencies[field]) {
      throw new TypeError(`Editor API configuration requires ${field} ${editorApiDependencies[field]}`);
    }
  }
}

export const platformConfigurationSchemas = {
  "component-configuration-v1": {
    entityIri: "https://ogentic.com/ontology/projects/ComponentConfiguration",
    decode: decodeComponentConfiguration,
  },
  "homepage-page-config-v1": {
    entityIri: "https://ogentic.com/ontology/homepage/HomepagePageConfiguration",
    decode(input: unknown) {
      const value = decodeHomepagePageConfiguration(input);
      if (value.page !== homepageResourceName) throw new TypeError(`Homepage configuration requires resource ${homepageResourceName}`);
      return value;
    },
  },
  "homepage-reader-config-v1": {
    entityIri: "https://ogentic.com/ontology/homepage/HomepageDataReaderConfiguration",
    decode(input: unknown) {
      const value = decodeHomepageDataReaderConfiguration(input);
      positive(value.readTimeoutMs, "readTimeoutMs");
      if (value.pageKey !== homepagePageKey) throw new TypeError(`Homepage reader requires page key ${homepagePageKey}`);
      return value;
    },
  },
  "ontology-editor-config-v1": {
    entityIri: "https://ogentic.com/ontology/components/OntologyEditorConfig",
    decode(input: unknown) {
      const value = decodeOntologyEditorConfig(input);
      positive(value.jobPollIntervalMs, "jobPollIntervalMs");
      positive(value.pullRequestPollIntervalMs, "pullRequestPollIntervalMs");
      return value;
    },
  },
  "component-editor-config-v1": {
    entityIri: "https://ogentic.com/ontology/components/ComponentEditorConfig",
    decode(input: unknown) {
      const value = decodeComponentEditorConfig(input);
      positive(value.pollIntervalMs, "pollIntervalMs");
      return value;
    },
  },
  "ontology-api-config-v1": {
    entityIri: "https://ogentic.com/ontology/components/OntologyApiConfig",
    decode(input: unknown) {
      const value = decodeOntologyApiConfig(input);
      verifyEditorApiDependencies(value);
      return value;
    },
  },
  "component-graph-api-config-v1": {
    entityIri: "https://ogentic.com/ontology/components/ComponentGraphApiConfig",
    decode(input: unknown) {
      const value = decodeComponentGraphApiConfig(input);
      verifyEditorApiDependencies(value);
      if (value.verifier !== "component-graph-verifier") {
        throw new TypeError("Component Graph API configuration requires component-graph-verifier");
      }
      return value;
    },
  },
} as const;

export type PlatformConfigurationSchema = keyof typeof platformConfigurationSchemas;

export function decodePlatformConfiguration(schema: PlatformConfigurationSchema, configuration: unknown) {
  return platformConfigurationSchemas[schema].decode(configuration);
}
