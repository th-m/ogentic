# Harness graph

Ogentic uses the project graph to capture decisions that users make before an AI harness develops an application. The homepage example is an authored Protobuf JSON document with a project objective, acceptance criteria, component constraints, and a schema for published content. [Ogentic example](../apps/ogentic/web/harness-graph.json)

## Node layers

Each node has a stable ID, a name, one layer, and any user-defined constraints. [v1 Protobuf contract](../contracts/proto/ogentic/harness/v1/graph.proto)

| Layer | Foundational inputs | Parent |
| --- | --- | --- |
| Project | Objective and acceptance criteria | Root |
| Environment | Local, preview, or production stage | Project |
| Application | Purpose | Project |
| Frontend | Framework | Application |
| Backend | Runtime | Application |
| Database | Engine | Application |
| Infrastructure | Provider and resource type | Environment |

## Relationships and data

- `contains` connects a parent to a child according to the table. A graph has one project root, and every other node has one parent. Node and relationship IDs are unique within their respective collections.
- `deploysTo` connects an application to an environment in the project. An application can target multiple environments.
- `dataFlow` connects a producer's output port to a consumer's input port. Within an app, a backend can exchange data with a frontend, a database, or another backend. Two backends can also exchange data across apps in the same project. A backend can exchange data with an infrastructure node when its app targets the infrastructure node's environment.
- Both ports must reference the same versioned data schema ID. A producer can feed multiple inputs. Each input has at most one producer. Declare request and response as separate flows when both directions carry data.

Port schemas use JSON Schema Draft 2020-12. Declare them in `dataSchemas` and reference them through each port's `schemaId`. Give an incompatible schema a new ID, such as `homepage-copy-v2`. The TypeScript graph contract checks that a relationship exists, validates the payload, and encodes a Protobuf transfer. The recipient checks the project, relationship, and schema against its graph and validates the payload before returning the destination node and port. [TypeScript graph contract](../contracts/harness/graph.ts)

## Generate and verify

Use Node.js 22.12 or newer. To verify the Rust bindings, install a stable Rust toolchain and make `protoc` available on your PATH for the Rust Protovalidate dependency.

```sh
npm ci
npm run generate:harness-contracts
npm run check:harness-graph
npm run test:harness-graph
cargo test --manifest-path contracts/rust/Cargo.toml
```

Protobuf is the source of truth for the shared messages. The generation command lints the contract and updates the Protobuf-ES TypeScript source and descriptor set. The Rust crate uses Prost to produce Rust bindings from that same descriptor set at build time. Both languages invoke Protovalidate after decoding. TypeScript uses Effect for graph-wide checks, routing, and typed errors. The Rust crate provides message encoding, decoding, and field validation. Adopt Tonic if a future integration requires gRPC services.

The Storybook and TanStack Start build workflow checks the authored graph. Declare provider API configuration in the app API specification. Supabase and AWS govern their deployed resources. [App API specification](app-api-components.md)

## Author and publish components

For an owner-operated production release with local evidence, see the [local graph publisher](local-graph-release.md). It checks two protected merges, records the exact export, and keeps artifact eligibility and observed activation in a private local ledger. Hosted publication uses the separate worker below.

The [component ontology specification](component-ontology.md) lists the concrete application, storage, and provider types and their proposed dedicated contracts.

Open **Projects → Components** for a linked project. A saved draft can hold unfinished Protobuf JSON. A verification job checks a specific draft version against the protected Git base and reports unresolved files, incompatible schema bindings, missing providers, and slot or action errors. Start another verification after changing the draft or its Git base.

Define a reusable type with a stable ID and version, a configuration schema, and the applicable ports, slots, and actions. Bind each graph instance to an exact type version. Declare its repository-relative source path and any direct table operations. Attach a port or table schema to the generated JSON Schema projection of a verified ontology entity. Plan a file path before it exists and add its implementation or deployment declaration before merging the graph PR. React renderers and action handlers must be registered in the application code.

Declare new ports and capability offers or requirements on the reusable type. Instances inherit that contract and choose connections and providers per environment. `contractDeclared: true` marks a deliberately empty type contract. The verifier rejects an instance declaration that conflicts with the selected type version. The editor shows inherited ports and eligible providers for the selected environment.

Supabase stores editable drafts, immutable verified graph and component revisions, jobs, and environment activation events. Each verified component instance has its own row with a foreign key to its exact type version and the source and table references from the verified graph. The worker exports the selected revision to `harness/projects/<project>/graph.json` and writes a digest and evidence to the sibling `manifest.json`. The author can keep editing after opening the PR. The worker checks the selected graph and source files at the reviewed head and actual merge commit. A checked merge becomes a published revision. The deployed release appears after activation.

Use `readPublishedHarnessRelease` with the checked digest and evidence from the merged Git tree when initializing a transfer runtime. It verifies the exported bytes and supplies the digest as the transfer revision. Both endpoints must provide the deployment environment.

The checked-in Ogentic seed drives the homepage, Projects, editors, sign-in, IDE and design-system surfaces. Builds derive the renderer and server adapter configurations from the same graph digest. They check renderers, slots, ontology pins, file paths, and the active homepage and editor HTTP bindings. The first rollout requires provisioning the linked project and submitting the seed through the same checked publication workflow.

```sh
bun --no-env-file --no-install tools/seed-platform-component-graph.ts \
  ogentic-homepage 1481789073 harness/projects/ogentic-homepage/graph.json
npm run check:harness-graph
npm run generate:platform-components
npm run check:platform-components
```

Run the seed command with `OGENTIC_COMPONENT_GRAPH_ADMIN_DATABASE_URL` set to the database administrator connection. The command preserves an existing draft. Set `OGENTIC_COMPONENT_GRAPH_RELEASE_DATABASE_URL` to a direct or session-pool PostgreSQL connection for the deployer. Run the Amplify build and deploy commands from the checked merge. The deploy wrapper holds a per-environment publisher lock, verifies the graph and bundle before uploading, and records activation after the environment serves the release. `npm run amplify:rollback -- production <commit-sha>` uses the retained, previously activated bundle.

Run `npm run build` and `npm run test:web` to exercise the Bun build and route contracts locally. `npm run test:packaged-auth:bun` starts a disposable Supabase stack and exercises the Bun server over loopback HTTPS with Chromium. Run `npm run amplify:bundle` and `npm run test:packaged-auth` to verify the Amplify Node compute bundle used for rollback. Both authentication checks need Docker, Chromium, and OpenSSL.

### HTTP profiles

Ogentic resources use `/v1` with Google AIP REST naming, structured errors, etag-protected draft updates, and project-scoped long-running operations. Use `GET /v1/pages/home` for the homepage resource. The project editor reads `/v1/projects/<project>/ontology` and `/v1/projects/<project>/componentGraph`. Supabase integrations use native PostgREST responses. Effect models the data and error channels. The web clients adapt the operations into TanStack Query with read cancellation.

## To do

- [ ] Define shared message conventions and adapters for events, WebSockets, and RPCs.
- [ ] Define the AI harness input from that same snapshot. Include the validated node constraints, allowed data flows, schema versions, and acceptance criteria so a run can be reproduced and checked against the approved inputs.
- [ ] Connect the published graph contract to the AWS Threads custom harness tool so other projects can be defined and managed through the same workflow.
