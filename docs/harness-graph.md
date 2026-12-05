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

## To do

- [ ] Define the schema model and durable storage for authored graphs, reusable data schemas, drafts, and immutable published revisions. Decide how ownership, access, migration, and history work.
- [ ] Define how a component binds its configuration and ports to immutable schema versions through stable IDs. Decide how the UI creates, previews, validates, and migrates those bindings.
- [ ] Define the code generation pipeline from a published graph snapshot. Decide which app artifacts are generated, how generators and templates are versioned, and how generated outputs relate to authored source.
- [ ] Define the AI harness input from that same snapshot. Include the validated node constraints, allowed data flows, schema versions, and acceptance criteria so a run can be reproduced and checked against the approved inputs.
- [ ] Connect the published graph contract to the AWS Threads custom harness tool so other projects can be defined and managed through the same workflow.
