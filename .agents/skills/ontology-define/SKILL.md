---
name: ontology-define
description: Define a new Ogentic ontology entity, interface, value, or relationship and get the definition verified before implementation.
---

# Define an ontology entity

1. Use `ontology-read` to check for a reusable concept. Establish the entity's name, stable IRI, identity, fields, and relationships.
2. Author an annotated `proto3` declaration under the project's `schema/`. Every field has a stable property IRI. Use explicit `optional` presence for singular scalars and put semantic requiredness in the property annotation.
3. Add valid and invalid fixtures in `schema/fixtures.json`. Include the edge cases that establish the entity's meaning.
4. Save and verify the draft in Projects, or run the shared `verify` command locally. Generate only after verification succeeds. Register bindings to the generated symbols when implementing database, API, UI, and Rust consumers.

Use the [homepage example](../../../ontology/projects/ogentic-homepage/schema/homepage.proto) and the [ontology workflow](../../../docs/ontology-workflow.md).
