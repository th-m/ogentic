# Publish a graph with the GitHub owner account

This optional local publisher uses the signed-in GitHub repository owner and a private, persistent SQLite ledger. It records its own review, publication, eligibility and deployment events. It never writes a hosted Ogentic revision or Supabase activation. For the hosted worker use [the graph workflow](harness-graph.md).

Run from a trusted Ogentic checkout with the pinned Bun, npm dependencies, Git and GitHub CLI. Keep the configuration, build artifacts and ledger outside Git. The operator must explicitly approve the graph and target. The tool checks GitHub, source and artifact evidence. It does not provision resources, modify GitHub, deploy software, query AWS or verify a human approval.

## Set up the candidate

Set `CONFIG` to the path of a private JSON file. Include the initial fields below.

| Field | Meaning |
| --- | --- |
| `slug`, `repository`, `repositoryId` | Project slug, GitHub owner/repository and immutable numeric ID as a string |
| `checkout` | Absolute path to the clean target checkout with the matching origin |
| `implementationPr`, `baseSha` | PR number and full Git SHA of its checked merge on main |
| `proposal`, `proposalDigest` | Absolute path to the reviewed production graph JSON and its independently reviewed, lowercase SHA-256 |
| `output`, `environment` | Absolute path to a new output directory and graph environment ID for production |

```sh
release_graph() { bun --no-env-file --no-install tools/local-graph-release.ts "$1" "$CONFIG"; }
release_graph prepare
release_graph replay
```

The publisher resolves each source from Git, validates the graph through the shared verifier and runtime reader, and generates the worker's canonical export. Resolve every planned file before publishing. Graphs with ontology projections or source line anchors need the hosted worker. Inspect `candidate.json` in the output directory. Keep this receipt out of the PR. The PR must contain only the two managed files under `harness/projects/<slug>/`, committed together from the implementation merge on the exact candidate branch printed by the tool.

## Review and publish

Add `graphPr` as the new PR number. Fetch both PR heads and their merge history in the target checkout. Protect main with the `ontology-contracts` check issued by GitHub Actions. Wait for the PR head and implementation merge checks. The operator reviews and records the open PR with `release_graph review`. Merge using the normal two-parent merge method. Fetch the new main commit and wait for its CI, then run `release_graph publish`. The head, tree, source blobs, checks, owner, versions and proposal must still match. Publication is tied to the graph merge commit.

## Record an AWS release

Use lowercase SHA-256 hex throughout. Build packages from the graph merge. Verify the intended deployment account, protected resources, migration plan, rollback and independent approval before each rollout. Keep raw credentials, room codes and player information out of every receipt.

1. Set `apiZip`, `workflowZip` and `bundle` to absolute paths and `bundleDigest` to the exact SHA-256 of the bundle JSON. Supply only the fields `projectSlug`, `environment`, `commit` (graph merge), `graphDigest`, `migrationDigest`, `phoneAuth` (paused), `api` and `workflow`. Each package has `sha256` and `s3VersionId`. Independently verify the uploaded object versions. Run `release_graph backend-eligible`. This permits a backend check before building the web app against its final endpoint.
2. Set `webRoot` to the absolute static build directory. Keep a new complete bundle JSON with all the same backend fields, adding `origin` (HTTPS without trailing slash) and `webDigest`. Hash each sorted relative path as UTF-8 followed by a zero byte and the file bytes in one SHA-256 stream. Update `bundle` and `bundleDigest`. Run `release_graph eligible`. Modified artifacts require new eligibility evidence.
3. After deployment, independently read back the actual target, every served file, migration digest, stack release, package hashes, object versions, Lambda versions and live phone settings. Set `observation` to the absolute path of the observation JSON. Include all complete bundle fields with observed values. Add positive integer strings at `api.version` and `workflow.version`, plus `bundleDigest`, `cloudFormationRelease`, the provider's actual `deploymentId`, `deploymentStatus` (SUCCEEDED), `active` (true) and `observedAt` in UTC. Run `release_graph activate` only for a matching successful readback.
4. On failure, set `failure` to an absolute JSON path with `deploymentId`, `observedAt` and a short, redacted `reason`. Use the corresponding eligible bundle and run `release_graph fail`. An existing event cannot be rewritten. Use a new provider deployment ID for a retry.

Use `release_graph status` to inspect history in `~/.ogentic/releases/graph.sqlite`. A publication or eligible build alone never indicates a live deployment. Protect the operator account and back up the private ledger. Run `bun --no-env-file --no-install test tools/tests/local-graph-release.test.ts` for offline tests.
