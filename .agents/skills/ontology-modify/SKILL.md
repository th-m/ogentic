---
name: ontology-modify
description: Modify an existing Ogentic ontology entity from a verified base while preserving wire identities and updating affected consumers and migrations.
---

# Modify an ontology

1. Start from the verified Git commit. Save its generated manifest for the diff and confirm the entity's existing IRI and consumers through `ontology-read`.
2. Update canonical `.proto` source and examples. Keep stable entity and property IRIs across a rename. Preserve Protobuf numbers and reserve retired names and numbers.
3. Verify and review the compatibility diff. Open the verified candidate's PR through Projects, or generate against the saved base manifest when working in a branch.
4. Compile affected database adapters, APIs, UI, and Rust consumers. Update each breaking binding explicitly alongside its migration and runtime tests. Run `npm run check:ontologies -- --base <base-commit>` from the project checkout and require the PR checks before merging.

See the [ontology workflow](../../../docs/ontology-workflow.md).
