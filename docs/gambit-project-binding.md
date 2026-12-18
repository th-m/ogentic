# Register Gambit in Ogentic Projects

[The binding tool](../tools/bind-gambit.ts) links `gambit` to `th-m/gambit` (GitHub repository `961238056`, branch `main`) and grants one authorized Supabase Auth user editor access. It touches only `ontology_private.projects` and `ontology_private.members` in the Ogentic control database. Gambit’s game database, the worker’s local run records and graph publication have separate lifecycles.

## Before binding

Use the [private editor setup](ontology-workflow.md#provision-the-private-editor-and-worker) for migrations and the GitHub App. Run from the repository root with the pinned Bun version, npm dependencies and a signed-in `gh` session with permission to read Gambit’s branch protection. Supply these values from trusted configuration. Keep secrets outside Git and command arguments.

| Environment variable | Confirmed value |
| --- | --- |
| `OGENTIC_SUPABASE_URL` | Ogentic control project’s canonical HTTPS Supabase URL |
| `OGENTIC_COMPONENT_GRAPH_ADMIN_DATABASE_URL` | Matching TLS direct or session pooler URL on port 5432 for database `postgres` with access to read and lock the selected Auth user, and read and insert project and member rows |
| `OGENTIC_ONTOLOGY_GITHUB_APP_ID` | Ogentic GitHub App numeric ID |
| `OGENTIC_ONTOLOGY_GITHUB_PRIVATE_KEY_FILE` | Path to its read-only private key |
| `OGENTIC_GAMBIT_INSTALLATION_ID` | Numeric installation ID for that App on the Gambit repository |
| `OGENTIC_GAMBIT_EDITOR_ID` | Approved editor’s UUID from the Ogentic Auth user directory |

The App must be active and have Contents and Pull requests write plus Checks read. The protected base must require the checks configured for both workers. Each defaults to `ontology-contracts`. If the workers override `OGENTIC_ONTOLOGY_REQUIRED_CHECKS` or `OGENTIC_COMPONENT_GRAPH_REQUIRED_CHECKS`, supply those same comma-separated lists.

## Verify, then apply

The default command makes GitHub reads and runs a read-only database transaction.

```sh
bun --no-env-file --no-install tools/bind-gambit.ts
```

`already-bound` means the authorized user is an editor or maintainer. `would-create-project-and-editor` and `would-add-editor` report the expected change. Conflicting repository or project records, missing or inactive Auth identities and viewer roles stop the operation. Review discrepancies before proceeding. The tool never changes an existing role.

To apply an approved binding, run the explicit write command and repeat the check. Both commands validate the live GitHub and Auth identities. The write transaction covers both rows and serializes concurrent invocations.

```sh
bun --no-env-file --no-install tools/bind-gambit.ts --apply
bun --no-env-file --no-install tools/bind-gambit.ts
```

Expect `already-bound` from the second command. Sign in as the authorized editor and confirm Gambit appears in Projects. Use the [graph workflow](harness-graph.md#author-and-publish-components) for the draft and verification. Binding alone does not publish a graph or deploy an application.

## Local verification

```sh
bun --no-env-file --no-install test tools/tests/bind-gambit.test.mjs
```

The tests use simulated GitHub responses and disposable PostgreSQL 17.10 on a random loopback port. They apply the repository’s ontology migration against a minimal Auth fixture, exercise concurrent applies and rollback, then check project visibility through the authenticated database function. No shared provider credentials are needed.
