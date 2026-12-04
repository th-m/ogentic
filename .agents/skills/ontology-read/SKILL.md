---
name: ontology-read
description: Inspect an Ogentic project's verified ontology, entity contract, fixtures, provenance, or consumers before implementing Rust, TypeScript, or PostgreSQL work.
---

# Read an ontology

1. Identify the project and the Git commit that selected its verified revision. Use the deployment's commit for a runtime question and the selected branch for implementation.
2. Run `cargo run --locked --manifest-path ontology/Cargo.toml -p ogentic-ontology -- read --project ontology/projects/<slug> --entity <IRI-or-name>`. Omit `--entity` to inspect the project.
3. Inspect `generated/manifest.json` for the revision digest, stable entity and property IRIs, pinned imports, and compatibility versions. Read `schema/fixtures.json` for examples and expected failures.
4. Find declarations of the entity IRI in app specs and calls to its generated contracts under database, server, and UI code. Include the Git SHA and ontology digest in the implementation handoff.

See the [ontology workflow](../../../docs/ontology-workflow.md).
