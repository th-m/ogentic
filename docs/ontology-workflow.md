# Author and release a project ontology

The Projects editor uses annotated `proto3` files as its source. Each project has a source bundle under `ontology/projects/<slug>/schema`. Supabase stores drafts, verified snapshots, jobs, and deployments. The Git commit selects the ontology that a build consumes.

## Author and verify

1. Open **Projects**, sign in, and select a project. Add or edit a source file and save the draft. An unsaved revision can contain incomplete Protobuf. A save with an older version returns a conflict so an author can reload and reconcile.
2. Verify the saved version. The report identifies source locations, breaking and additive changes, and the Git base. An editor can open a PR from a successful verification of the current draft. If the base moved, verify again against the new base.
3. Review the PR and its `ontology-contracts` check. Reconcile migrations and the affected DB adapter, API, UI, and Rust bindings on the branch. The worker tracks the PR head and verifies that subsequent code fixes carry the same ontology digest.

Use a stable IRI for each declaration. Wire numbers belong to their original fields. Retire fields by reserving names and numbers. Use explicit scalar presence and declare requiredness in the annotation. Repeated semantic values are sets. To import a verified dependency, vendor its sources under `schema/imports/` and pin each file with an entry in `schema/ontology.lock` of the form `{"imports":{"imports/dependency.proto":"<sha256>"}}`. Include transitive imports.

The profile supports entities, interfaces, value messages, and associations. Verification checks asserted fixture data with SHACL and checks the stated RDFS/OWL entailments independently. The inference profile covers subclass and subproperty propagation, inverses, and transitivity. RDF and SHACL graphs are emitted as Turtle. The [homepage source](../ontology/projects/ogentic-homepage/schema/homepage.proto) and [fixtures](../ontology/projects/ogentic-homepage/schema/fixtures.json) demonstrate the project format.

Entity and property annotations accept `metadata: { label: "Display name" aliases: "Synonym" provenance: "urn:source:reference" }`. Aliases and provenance can repeat. The graph exports them as SKOS labels and PROV derived-from links. Metadata edits preserve the compatibility version.

## Use the CLI and generated contracts

Run `npm ci` and use the Rust toolchain pinned in `ontology/rust-toolchain.toml`. The CLI and background worker use the same verifier and generator.

```bash
cargo run --locked --manifest-path ontology/Cargo.toml -p ogentic-ontology -- read --project ontology/projects/ogentic-homepage --entity HomepageContent
cargo run --locked --manifest-path ontology/Cargo.toml -p ogentic-ontology -- verify --project ontology/projects/ogentic-homepage
cargo run --locked --manifest-path ontology/Cargo.toml -p ogentic-ontology -- generate --project ontology/projects/ogentic-homepage --base /tmp/base-ontology-manifest.json
npm run check:ontologies -- --base <git-commit>
```

For an existing project, export the prior `generated/manifest.json` from the verified Git base and pass it to `generate` and `diff` with `--base`. Commit the source and generated outputs together. The output includes domain contracts and decoders, Protobuf-ES and Prost wire code, PostgreSQL mappings, and the verified digest. SQL changes use reviewed migrations and named queries. Run `sqlc diff` and `sqlc vet` against a freshly migrated database.

Declare domain consumer bindings in the app spec. Keep the expected compatibility version at each binding. A breaking change fails its type check until the consumer reconciles and accepts the new version. Optional compatible fields and metadata edits keep existing pins. PostgreSQL schema checks run in addition to the consumer type checks.

## Provision the private editor and worker

Apply the Supabase migrations. Configure the web server with `OGENTIC_SUPABASE_URL`, `OGENTIC_SUPABASE_PUBLISHABLE_KEY`, and the trusted HTTPS `OGENTIC_WEB_ORIGIN`. Add the origin's `/auth/confirm` endpoint to Supabase Auth's allowed redirects. Sign-in begins at `/projects/sign-in`.

Provision a project in `ontology_private.projects` with its slug, display name, GitHub repository name and numeric ID, GitHub App installation ID, and protected base branch. Add authorized Supabase Auth user IDs to `ontology_private.members`. Viewers can read, and editors and maintainers can save, verify, and request a PR. For an existing ontology, seed the initial draft files from the selected Git revision or use the editor to add them.

Install a GitHub App on the linked repository with Contents and Pull requests write and Checks read. Require the `ontology-contracts` check on the protected branch. Build a private worker container from the repository root.

```bash
docker build -f ontology/worker/Dockerfile -t ogentic-ontology-worker .
```

Set `OGENTIC_ONTOLOGY_DATABASE_URL` for a dedicated TLS Postgres login granted `ontology_worker`, `OGENTIC_ONTOLOGY_GITHUB_APP_ID`, and `OGENTIC_ONTOLOGY_GITHUB_PRIVATE_KEY_FILE` for a read-only key mount. The worker polls Postgres and talks to GitHub over HTTPS. It runs without an inbound port. To configure different required check names, set the comma-delimited `OGENTIC_ONTOLOGY_REQUIRED_CHECKS`.

After the checked commit's migrations and deployment succeed, have the deployment job record the release with a separate TLS database login granted `ontology_deployer`. Set its connection string as `OGENTIC_ONTOLOGY_RELEASE_DATABASE_URL` and run the reporter from a checkout containing the deployed commit.

```bash
npm run ontology:deployed -- ogentic-homepage production <deployed-commit-sha>
```

The reporter selects the digest from that Git commit. Postgres records it only when it matches a reconciled PR with successful checks and the same merge SHA.
