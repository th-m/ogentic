# Component ontology specification

Ogentic uses **component type** for a reusable definition and **component instance** for a configured use in a project. A **node** is the graph record that represents an instance or a structural item such as an environment. Each component instance binds an exact type version, has a Git implementation or deployment reference, and belongs to a verified graph revision in Supabase. [Harness contract](../contracts/proto/ogentic/harness/v1/graph.proto) · [Instance persistence](../supabase/migrations/20261205200003_component_instances.sql)

## Inventory and status

This specification covers the Ogentic seed and every component kind accepted by AppSpec. The seed declares 65 component types and 68 instances across 26 frontend, 13 backend, 15 database, and 11 infrastructure types. Its five other nodes are the project, application, and three environments. Nine types now use version `2` for the homepage read path and both project editors. Six of those types have dedicated configuration projections. The remaining specialized configurations and provider contracts in the linked specifications are proposals. [Seed graph](../harness/projects/ogentic-homepage/graph.json) · [Configuration decoders](../apps/ogentic/web/src/platform/verified-configurations.ts)

| Specification | Coverage |
| --- | --- |
| [Application](component-ontology-app.md) | Frontend renderers, page slots and actions, server adapters, and application operations |
| [Reusable UI patterns](component-ontology-ui-patterns.md) | The eight reusable compositions in the feature guide, including the Data Table renderer |
| [Storage](component-ontology-storage.md) | Platform database, seven public table projections, and fourteen private storage components |
| [Supabase and PostgreSQL resources](component-ontology-supabase.md) | Every supported resource kind and the native Data API profile |
| [AWS and other infrastructure](component-ontology-aws.md) | Every AWS AppSpec kind, Amplify deployment, GitHub and CI, and the local IDE services |

AppSpec supports 22 resource kinds and two API kinds. The current Ogentic AppSpec declares one Supabase project, seven public tables, and one PostgREST API. The seed also includes configured infrastructure such as Amplify and GitHub. Storybook examples demonstrate supported AWS and Supabase kinds. A deployment or live capability requires matching environment evidence. Shared UI primitives and helpers are covered by their owning feature’s implementation files. [AppSpec union](../contracts/domains/projects/api-components.ts) · [Ogentic AppSpec](../apps/ogentic/web/app-spec.ts)

The checked-in graph is a bootstrap seed. Checked publication and live activation are recorded separately. The older seven-node transfer example remains available as a compatibility fixture. [Bootstrap seed](../harness/projects/ogentic-homepage/graph.json) · [Transfer example](../apps/ogentic/web/harness-graph.json)

## Shared contracts

| Concept | Authoring rule |
| --- | --- |
| **Component type** | Keep the existing stable `id` and select an immutable `version`. A dedicated configuration has an ontology `VALUE` and a generated projection. Reuse a shared value when several components genuinely have the same fields. Default new versions of existing generic types to `2`. |
| **Component instance** | Keep the node ID stable across revisions. Use `componentType` to bind the exact definition. Put instance settings in `configuration`, implementation provenance in `sourceFile`, and runtime I/O in ports. A definition and an instance can reference distinct files. |
| **Entity and value identity** | Extend the existing Project and Homepage ontology projects when they own the meaning of a declaration. Give reusable component configurations stable IRIs under `https://ogentic.com/ontology/components/<PascalCase>`. Use `ENTITY` for an identifiable domain object, `VALUE` for a structured value, `INTERFACE` for shared semantics, and `ASSOCIATION` for a relationship with attributes or provenance. |
| **Schema selection** | Pin the entity IRI, ontology digest, compatibility version, projection ID, and artifact path on the graph’s `DataSchema`. Let generated JSON Schema validate the graph configuration and payloads. Consumers pin the generated compatibility versions they accept. |
| **Deployment and access** | Provider IDs resolve within the project and environment. Bind an operation to the eligible provider and revision for that environment. Authentication, grants, reachability, and deployment evidence are runtime concerns checked by the relevant adapter or release verifier. |

`T?` means an optional field. Ontology values represent absence by omission. Transport or SQL projections may represent absence as `null` when their contract says so. `T[]` is a set unless the contract defines ordering. For an ordered ontology value, use `position` on each item and check uniqueness and order at the consuming boundary. `Ref<T>` is a reference to an instance or provider resource of kind `T` in the checked graph. `EntityRef<T>` is a semantic reference to an instance of `T` by its verified identity. An IRI names a declaration. A graph ID identifies an instance. [Ontology model](../ontology/compiler/src/model.rs) · [Ontology workflow](ontology-workflow.md)

Use explicit `optional` for singular Protobuf scalars and mark semantic presence in the ontology annotation. Assign new field numbers once and reserve retired names and numbers. Model typed configurations and payloads with declared values, entities and enums. Keep graphs, opaque artifacts, and legacy JSON maps in their owning graph or transport contract. Reference those payloads by format and digest in the ontology when needed. Wide provider and SQL identifiers use validated decimal strings at the domain boundary where the ontology profile’s `int32` would lose information. Provider constraints such as hostname policy, scheduling syntax and vector dimension checks run in the provider or graph validator. [Ontology profile checks](../ontology/compiler/src/normalize.rs)

### Type-level ports and operations

`ComponentType` describes configuration, renderer, slots, actions, and a reusable port and capability contract. The versioned Protobuf fields are in use on the active component types.

```proto
repeated Port input_ports = 10;
repeated Port output_ports = 11;
repeated Capability capabilities = 12;
optional bool contract_declared = 13;
```

Verification checks declared contracts even when a type has no installed instances. `contract_declared: true` also allows a type to declare an intentionally empty contract. Installed instances inherit the contract of their exact type version. Verification rejects conflicting declarations. Runtime JSON and binary representations provide effective ports and capabilities. Persisted JSON keeps inherited declarations on the type to avoid repeating them on every instance. Environment bindings, placements, and direct connections remain instance-specific. Legacy graph types continue to use their instance declarations. Choose a new component type version when changing its contract. [Current graph contract](../contracts/proto/ogentic/harness/v1/graph.proto) · [Graph validation](../contracts/harness/registry.ts)

### Relationships

| Relationship | Source and target | Cardinality and verification |
| --- | --- | --- |
| `contains` | Structural parent to child node | Each non-root node has exactly one parent at its permitted layer. |
| `deploysTo` | Application to environment | Zero or more distinct targets in a draft. A published capability must resolve in every environment eligible for its consumer. |
| `dataFlow` | Output port to input port | Each input has at most one producer. An output may fan out. Both ports use the exact schema ID. A request and response travel on separate flows when both are modeled. |
| `bindsCapability` | Consumer requirement to provider offer | One binding per requirement and environment. Contract ID, version, protocol, HTTP profile and corresponding port schemas must match. Both endpoints must be eligible in the selected environment. |
| `UiPlacement` | Child instance in a parent slot | A child has one placement in its application. Positions are unique within a slot. The renderer’s minimum, maximum, and allowed types constrain placement. |
| `UiActionBinding` | UI action to the owning application’s backend operation | An action selects one compatible offer. The renderer exposes the named action and the handler checks access at execution. |
| `TableUse` | Component to qualified `TableDefinition` | Each binding lists explicit operations. `manage` belongs to the owning database node. Check row projection and grants against the migrated target. A component that calls an API inherits the operation’s result contract and declares its own table use only when it accesses that table directly. |

Provider relationships such as `replicaOf`, `routesTo`, `usesVpcLink` and `indexes` are typed references in provider declarations. Tooling can derive the visual edges from those references. Use an ontology association where the relationship itself carries independent provenance or effective dates. Keep the offer and requirement binding as the executable relationship. [Graph verifier](../contracts/harness/graph.ts) · [Registry validation](../contracts/harness/registry.ts)

### Operation shapes

An operation names its input, success, and expected failure contracts. A port carries one pinned projection. An adapter can map a provider response into a domain value and then into a distinct public projection. For example, a native PostgREST row is decoded as `HomepageContent`, then the owned API serializes the named `Page` resource with the fields appropriate for public use. An absent database row and a denied query require separate evidence before the adapter can distinguish them. [Homepage data adapter](../apps/ogentic/web/lib/homepage.ts) · [Page adapter](../apps/ogentic/web/lib/homepage-response.ts)

```ts
type Operation<Input, Success, Failure, Requirements = never> =
  (input: Input) => Effect.Effect<Success, Failure, Requirements>
```

In TypeScript use the typed Effect failure channel and adapt to TanStack Query at the browser boundary. In Rust use the generated domain values and `Result<Success, Failure>` with dependencies supplied explicitly. Validate incoming data before exposing a success value. Pass cancellation through HTTP and provider reads. Model draft save concurrency with etags and stable job identity. [Effect and API contracts](../contracts/domains/projects/aip.ts) · [Browser adapter](../apps/ogentic/web/lib/aip-client.ts)

| HTTP profile | Exposure | Response contract |
| --- | --- | --- |
| `aip-rest-v1` | Ogentic-owned resource API | Named resources, AIP list responses, etag and update-mask writes when applicable, long-running operations for jobs, and AIP-193 errors. Declare each case by status, media type, body or empty response, and typed headers. |
| `supabase-postgrest-v1` | A Supabase Data API component | Native rows, singular representation, range and preference headers, native errors, and the declared return of each SQL function. Declare table operations or RPCs individually against pinned entity projections. |

The contract for an AWS provider command is a provider input or result. An HTTP route that fronts the command still selects its AIP operation shape. Model required `websocket` transport as a capability so a missing connection invalidates a target environment. Shared event, WebSocket message, and RPC envelope formats require their own specifications. [HTTP profiles](../contracts/domains/projects/supabase/spec.ts) · [Harness capability contract](../contracts/proto/ogentic/harness/v1/graph.proto)

## From a specification to a verified component

1. Author or extend the annotated `.proto` declarations and their fixtures. Use a concrete entity that embeds a configuration value when testing that value with ontology fixtures. Reuse existing IRIs and pin imported source content. Prove field presence, invalid data rejection, and ontology compatibility before generating bindings.
2. Register the next component type version and pin the generated projections for configuration, ports, table rows, and operation payloads. Replace the generic configuration on selected instances by an explicit migration. Preserve historical graph revisions and require an explicit compatibility decision for each affected Rust, TypeScript, and database consumer.
3. Bind typed providers per environment and add Git references for the type and instance. Verify source paths against the reviewed tree. Verify PostgreSQL column shape, grants, and policies independently of the graph. Record checked graph publication, then record activation for the exact app artifact and environment.
4. Cover a valid and invalid case for every configuration and operation. Check wrong type versions, mismatched transport, missing environment binding, missing Git source, unauthorized data exposure, and stale draft writes. Use a compatible optional addition and a breaking field change to test propagation through registered consumers. [Ontology skills](../.agents/skills/ontology-define/SKILL.md) · [CI checks](../.github/workflows/ontology.yml)
