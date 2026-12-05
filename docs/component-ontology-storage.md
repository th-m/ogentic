# Ogentic storage component types

The platform graph has one PostgreSQL database component and fourteen private table components. It also declares seven public `TableDefinition` entries owned by that database. This specification preserves the current SQL identities and describes the proposed dedicated component configurations and row contracts. [Platform graph](../harness/projects/ogentic-homepage/graph.json)

## Database owner and common table configuration

`platform-postgres` uses `PlatformPostgresConfig`. It has required `label`, `projectResourceId`, `minimumServerMajor`, and `schemaNames`. Resolve the project resource to the configured Supabase target for the deployment environment. Verify the actual PostgreSQL version, the declared schemas, and the migrations there. Use the existing `SourceFile` for migration provenance. It owns its seven public table declarations and the private control-plane stores below. The main app consumes them through the reviewed PostgREST adapters and worker functions. [AppSpec](../apps/ogentic/web/app-spec.ts) · [Current PostgreSQL checks](../tools/check-ontology-postgres.ts)

Use one `ManagedTableConfig` value for private table components with required `label`, `databaseComponentId`, `schemaName` and `relationName`. `databaseComponentId` resolves the owning database in the same project and application. The qualified name must resolve to exactly one table in that database. Reuse this configuration for all store kinds. Pin each distinct row shape, key, and allowed operations separately through `TableDefinition`, the relevant adapter's operations, and its typed projections. The public and private database schemas remain SQL concerns. Any control-plane actor targets a named operation with that actor’s grants.

This annotated Protobuf defines the shape of the database configuration. `minimumServerMajor` must be positive and `schemaNames` must contain valid distinct PostgreSQL identifiers. `projectResourceId` is a graph resource ID with the target and deployment checks described above.

```proto
syntax = "proto3";
package ogentic.components.v1;

import "ogentic/ontology/v1/options.proto";

option (ogentic.ontology.v1.ontology) = {
  iri: "https://ogentic.com/ontology/components"
};

message PlatformPostgresConfig {
  option (ogentic.ontology.v1.entity) = {
    iri: "https://ogentic.com/ontology/components/PlatformPostgresConfig"
    kind: VALUE
  };

  optional string label = 1 [(ogentic.ontology.v1.property) = {
    iri: "https://ogentic.com/ontology/projects/componentLabel"
    required: true
    nonblank: true
  }];
  optional string project_resource_id = 2 [(ogentic.ontology.v1.property) = {
    iri: "https://ogentic.com/ontology/components/postgresProjectResourceId"
    required: true
    nonblank: true
  }];
  optional int32 minimum_server_major = 3 [(ogentic.ontology.v1.property) = {
    iri: "https://ogentic.com/ontology/components/postgresMinimumServerMajor"
    required: true
  }];
  repeated string schema_names = 4 [(ogentic.ontology.v1.property) = {
    iri: "https://ogentic.com/ontology/components/postgresSchemaName"
    required: true
  }];
}
```

## Public data projections

Reuse the existing verified IRIs in `ogentic-homepage`. Keep the fields a consumer reads distinct from the full physical row. Use an explicit column map for each projection, including name normalization and SQL null handling. Domain dates use `YYYY-MM-DD` and timestamps use the ontology’s RFC 3339 codec. Preserve numbers used as provider identities as decimal strings when crossing the JSON boundary. [Homepage ontology](../ontology/projects/ogentic-homepage/schema/homepage.proto) · [Content migration](../supabase/migrations/20261202225755_ogentic_homepage.sql) · [Demo graph migration](../supabase/migrations/20261203204017_add_homepage_project_graph.sql)

| Table ID and existing projection | Row keys and consumer contract | Constraints and relationships |
| --- | --- | --- |
| `homepage-content` → `HomepageContent` | `pageKey`, `headline`, `productSummary`, `audienceSummary`, `ctaLabel?`, `ctaUrl?`, `publishedAt?`. Physical key `page_key`. | One row for `home`. CTA label and URL are present together. A public reader sees only published rows. Preserve the generated physical mapping and named `ReadHomepageContent` query. |
| `homepage-metrics` → `HomepageMetric` | Physical key `slug`. The selected row carries `customer_count: int32` and `measured_on?: string` in the existing projection. The public metric requires a validated calendar date. | Nonnegative count. Public data excludes demo and unpublished rows. The reader picks the newest measurement and uses `slug` as its tie-breaker. Keep `slug`, demo and publication controls in storage. |
| `homepage-testimonials` → `HomepageTestimonial` | Physical key `slug`. The selected row carries required `quote` and `attribution`. | Both strings are nonblank. Sort displayed testimonials by positive `display_order`, then `slug`. Only published non-demo rows are visible. |
| `ogentic-graph-projects` → `PublishedGraphProject` | Required `slug` is the current verified projection and physical key. Storage also holds `repository_id` and `published_at?`. | Many project records can refer to the same repository. Access is scoped to the published Ogentic demo. A replicated inspector projection keeps the project identity and checked release digest. |
| `ogentic-graph-repositories` → `PublishedGraphRepository` | Physical key `github_id`. The selected row exposes required `owner` and `name`. | An immutable numeric ID identifies the repository across rename. Add display owner and name only for an authorized public project. The branch name is display or authoring metadata. |
| `ogentic-graph-nodes` → `PublishedGraphNode` | Composite physical key `(project_slug, node_key)`. Current projection carries `node_key`, `kind`, `name`, `summary`. | Add a typed `GraphFact` value with `label` and `value` for the inspector’s string metadata. The projection adapter can translate the legacy `facts` object into a set with one fact per label. Preserve the allowed node kinds and project scope. |
| `ogentic-graph-node-sources` → `PublishedGraphSource` | Composite key `(project_slug, node_key, source_key)`. Current projection carries `source_key`, `path`, `commit_sha`. | Specify a `PublishedSourceLink` projection with the source key, label, source role, pinned repository/commit, path, and optional paired line bounds. The source row references both the exact project node and that project's repository. Verify path and lines against the commit before deriving a URL. |

`data-reader` may select the three homepage tables. `graph-reader` may select the four demo graph tables. `platform-postgres` owns management of all seven. These are explicit graph table uses. The frontend consumes the adapters’ output contracts. A packaged graph inspector can derive links from the checked deployment commit. The public demo tables support the local fallback and its own historical sources. [Homepage reader](../apps/ogentic/web/lib/homepage.ts) · [Graph reader](../apps/ogentic/web/lib/homepage-graph.ts)

## Private project and component stores

All entries below exist as SQL tables and graph database component types. They need private row or RPC projections beyond the generic graph configuration. Use `UUID` for project, actor, revision, job and event keys. Use positive `int32` for draft versions and validated decimal strings for wide provider IDs in domain projections. `CommitSha` is a lower-case 40-character Git hash, and `Digest` is a lower-case 64-character SHA-256. The existing optimistic-write RPCs can return an empty draft with version `0` before a draft row exists. A saved row has version `1` or greater.

### Ontology authoring

| Graph type and physical relation | Row contract and key | Access or invariant |
| --- | --- | --- |
| `ontology-projects` · `ontology_private.projects` | Reuse `Project` with `id`, `slug`, `name`, `repository`, `baseBranch`. Private `ProjectRepositoryBinding` adds `repositoryId`, `installationId` and derived `sourcePath`. | One repository binding per project. Membership views expose the existing safe project projection. The worker checks numeric repository identity and protected branch when using the binding. |
| `ontology-members` · `ontology_private.members` | `ProjectMembership` association with `projectId`, `userId`, `role: viewer / editor / maintainer`. Key `(project_id, user_id)`. | The relation references `auth.users` and a project. Viewer can read. Editor and maintainer can save and enqueue. Scope every query by current authenticated membership. |
| `ontology-drafts` · `ontology_private.drafts` | Reuse `OntologyDraft` version and update time. Compose proposed `SourceBundle` for `files`. Key `project_id`. | Save with version comparison. `SourceBundle` contains unique `SourceTextFile` values with `path` and `text`. The adapter translates the existing SQL JSON object and AIP `files` map. Path and bundle constraints stay at ingest. |
| `ontology-revisions` · `ontology_private.revisions` | Reuse `VerifiedOntologyRevision` for `id`, `digest`, `baseSha`, `draftVersion`, `createdAt`. Private fields include project, verifier, source bundle, verification report, and generated artifacts. | Immutable checked snapshot keyed by ID. Project, draft version, digest, and base commit identify a reproducible verification. Expose artifact metadata or typed references in a summary. |
| `ontology-jobs` · `ontology_private.jobs` | `OntologyJobRecord` composes `ProjectJob`, `SourceBundle`, and `OntologyVerificationReport`. Key `id`. | Store one requested revision for `open_pr`, and neither a requested revision nor PR target for `verify`. The worker manages leases, retries and PR state. Public AIP operation metadata excludes the lease and private source bundle. |
| `ontology-releases` · `ontology_private.releases` | `OntologyDeploymentReceipt` with `projectId`, `environment`, `commitSha`, `revisionId`, `deployedAt`. Key `(project_id, environment, commit_sha)`. | A release points to a checked ontology revision in the same project and matching commit. The deployer records it through the existing receipt operation. |

[Ontology control-plane migration](../supabase/migrations/20261204173617_project_ontology.sql) · [Existing domain projections](../contracts/domains/projects/ontology.ts)

### Component graph authoring and activation

| Graph type and physical relation | Row contract and key | Access or invariant |
| --- | --- | --- |
| `component-drafts` · `component_graph_private.drafts` | `ComponentGraphDraftRecord` with project, version, draft `ProjectGraph` payload, updated time. Key `project_id`. | Keep the draft editable, including incomplete graphs. Use `ProjectGraph` ProtoJSON at the graph boundary. Apply size, project role and etag checks on writes. |
| `component-revisions` · `component_graph_private.revisions` | `VerifiedComponentGraphRevision` with project, revision ID, verifier, draft version, base commit, digest, created time, report, and graph/export references. | A successful report is required. The `graph.json` and `manifest.json` exports are immutable. The graph digest covers the exact normalized bytes. |
| `component-component-revisions` · `component_graph_private.component_revisions` | `ComponentTypeRevisionRecord` with project, `typeId`, `typeVersion`, snapshot `revisionId`, exact `ComponentType` definition and `createdAt`. Key `(project_id, type_id, type_version)`. | One immutable definition per project type and version. Different contents require a new version. |
| `component-jobs` · `component_graph_private.jobs` | `ComponentGraphJobRecord` composes `ProjectJob`, the draft graph, and `GraphVerificationReport`. Key `id`. | Deduplicate by project/draft/kind/requested revision. The running job owns its lease. The browser sees the authorized operation projection and safe diagnostics. |
| `component-releases` · `component_graph_private.releases` | `ComponentGraphPublication` with project, checked `commitSha`, graph `revisionId` and `publishedAt`. Key `(project_id, commit_sha)`. | A checked merge selects one graph revision in that project. Activation is a separate association. |
| `component-instance-revisions` · `component_graph_private.component_instance_revisions` | `ComponentInstanceRevisionRecord` with project, snapshot ID, node ID, exact type ID/version, node payload, source, and table uses. Key `(project_id, revision_id, node_id)`. | Derive the row, source, and table uses from the exact typed node. The snapshot and type version foreign keys are project-scoped. Structural graph nodes have no component instance row. |
| `component-activation-events` · `component_graph_private.activation_events` | `ComponentActivation` with event UUID, activation order, project, environment, `commitSha`, `action: record / rollback` and activation time. | Append-only identity and event order. The newest event selects the active release for the project/environment. A replay of an earlier event preserves the selected release. Rollback targets a previously active release in that environment. |
| `component-activation-bundles` · `component_graph_private.activation_bundles` | `ActivationBundleReceipt` with event UUID and `artifactDigest`. | One exact artifact per bundle-backed activation. Rollback binds the retained artifact digest as well as the commit. Older activation events can predate the bundle association. |

[Graph control-plane migration](../supabase/migrations/20261205200000_component_graph.sql) · [Instance rows](../supabase/migrations/20261205200003_component_instances.sql) · [Activation](../supabase/migrations/20261205200001_component_graph_activation.sql) · [Bundle receipts](../supabase/migrations/20261205200002_component_graph_bundle_receipt.sql)

`ProjectJob` composes the shared job identity, `kind: verify / open_pr`, `status: queued / running / succeeded / failed / stale`, draft version, actor, timestamps, optional result revision, and optional `PullRequestReceipt`. A receipt carries the repository-scoped PR number and URL, head and merge commits when present, PR state, and check state. `VerificationDiagnostic` carries severity, code, message and optional source path or line. The graph report adds graph-addressed diagnostics. Keep worker lease tokens, retry timing, PR polling times, and raw artifacts in private operation projections. [Job and graph domain contracts](../contracts/domains/projects/component-graph.ts)

## Verification

- Check that public projected column names, SQL types and nullability still match their ontology contracts. Test anonymous reads of published rows and deny unpublished content, demo metrics, private graph data, and public mutations.
- Give each private row projection fixtures for its key, foreign keys, and nullable fields. Verify `source_file` and `table_uses` derive from the snapshot and that a stale or cross-project write cannot change the published revision.
- Verify named RPC input names, supported SQL types, permissions, and result decoders separately from data table declarations. Validate job leases, project isolation, verified merge receipts, and activation replay with disposable PostgreSQL. [Existing SQL checks](../supabase/tests/component-graph/workflow.sql) · [Packaged Auth smoke test](../tools/tests/web/packaged-auth.smoke.mjs)
