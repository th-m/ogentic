---
name: ontology-extend
description: Extend an Ogentic ontology by composing existing verified interfaces, value messages, or relationships, or by pinning a vendored ontology dependency.
---

# Extend an ontology

1. Use `ontology-read` to resolve and inspect the dependency at its verified Git revision. Reuse its IRI and meaning.
2. Compose existing value messages or declare interface membership and explicitly supply its properties with matching IRIs, types, and cardinality. A pinned cross-project import uses the source under `schema/imports/` and its exact SHA-256 in `schema/ontology.lock`. Pin its transitive imports too.
3. Verify fixtures for the composition. For subclass, inverse, or transitive behavior, include asserted facts and expected entailments.
4. Run `diff --base <base-manifest>` in the shared CLI before generation. Optional compatible additions retain the compatibility version. Route narrower or changed contracts through `ontology-modify`.

See the [ontology workflow](../../../docs/ontology-workflow.md).
