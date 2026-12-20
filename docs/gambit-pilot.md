# Gambit through the local application worker

The [project registration](../harness/projects/gambit/registration.json) pins [preview graph v6](../harness/projects/gambit/graph.json) to [Gambit merge `0b10d68`](https://github.com/th-m/gambit/commit/0b10d68939f3465d83433db29b224048a3c3d1dc). All 11 source files, including the lobby migration, are pinned to Git blobs from that commit. The [operator guide](https://github.com/th-m/gambit/blob/0b10d68939f3465d83433db29b224048a3c3d1dc/PREVIEW.md) covers local play, AWS deployment and the emergency stop for phone sign-in.

The [production manifest](https://github.com/th-m/gambit/blob/0b10d68939f3465d83433db29b224048a3c3d1dc/harness/projects/gambit/manifest.json) binds 12 source files to the implementation in [Gambit #10](https://github.com/th-m/gambit/pull/10). The [local publisher](local-graph-release.md) records publication and deployment separately. The release requires the checked graph merge, matching artifact versions and a live readback.

## Lobby and recovery

[Gambit #9](https://github.com/th-m/gambit/pull/9) moves public names inside the shared lobby. A host can manage reservations, approve claims, transfer the table and set three timers. Restoring the session looks up one active membership, including a pending seat. A missed action and a deliberate departure use different bot rules.

The worker started from [`092366f`](https://github.com/th-m/gambit/commit/092366fcfbd866a0470b7b260fa2a256e1b1db24) with graph v4 and [contract v2](https://github.com/th-m/gambit/blob/b856fd678e0706d5e56dbd75bab8f98a08d8b721/ogentic/contract.md). That base came from [Gambit #8](https://github.com/th-m/gambit/pull/8), which added four playable worlds and text sign-in to [#7](https://github.com/th-m/gambit/pull/7). The latter superseded [#5](https://github.com/th-m/gambit/pull/5) and [#6](https://github.com/th-m/gambit/pull/6). The merge of #9 has the same Git tree as the checked candidate below.

| Reproducible input or check | Local evidence |
| --- | --- |
| Worker | `774970a6-b4a4-442d-9fcd-f0dd27bffc6b` on `graph/gambit-774970a6-b` |
| Worker graph v4 SHA-256 | `4a3d517785a2e19b443db9dfe54cb22814d32aa4d9a6c26140555f426cc868be` |
| Candidate | [`b856fd6`](https://github.com/th-m/gambit/commit/b856fd678e0706d5e56dbd75bab8f98a08d8b721), tree `77e2b48eb3431b55b32a3bc0380dcf2b792a0eb5`, [CI run](https://github.com/th-m/gambit/actions/runs/50538788402) |
| Worker checks | Rust workspace, TypeScript, CDK synthesis, web build and 32 Chromium scenarios passed on that tree. The local SPA readback SHA-256 was `ff654fcb05d70547d0cfa238bd2a84977c4b238e0fe1b903a5bce5b37febeeba`. |
| Four worlds | Each ran a complete eight-human game with both reservation paths, one replayed Start, 24 leadership votes, three teams, 11 mission passes, one guess and eight matching reveals. |
| Recovery | Eight returning sessions joined a second table. Six left the lobby. With all clients away, the server resolved two missed ballots. The guest then left deliberately and reclaimed the same role and disguise. All memberships cleared on completion. |
| Data and Auth | The disposable database passed concurrent admission, receipt, expiry, visibility, old-state and stale-writer checks. An isolated Auth fixture tested a text host with seven guests. The separate signed SMS hook fixture used a local sink. |

The [roadmap](roadmap.md#gambit-lobby-and-recovery) records the observed delays, recovery steps and owners. For the sandbox, compare the stack versions and package hashes, migration history, Amplify manifest and the [opt-in Google walkthrough](https://github.com/th-m/gambit/blob/b856fd678e0706d5e56dbd75bab8f98a08d8b721/ogentic/verify-preview.ts) separately. Keep room codes, contacts, browser storage and private roles out of the record. Production still requires a reviewed graph export and matching release record.

## Preview SMS verification

The approved Twilio campaign is active on the sandbox preview. The game API records consent before it requests a code. Supabase Auth signs a request to a separate Rust Lambda. Only a matching, unspent receipt less than 30 seconds old permits a send. The sender commits the claim before calling Twilio. A claim records permission consumed and does not establish delivery.

The sender deployed at `82e1470` as version 1 in `GambitPreviewSms`. The existing game API and durable workflow stayed at version 6. The endpoint rejected unsigned and altered requests with HTTP 401. A direct request to Supabase Auth without consent returned HTTP 403. The isolated Auth suite covered a new user, a returning user, missing and expired consent, and replay.

After activation, a signed-out browser requested one text from the preview. The hook claimed the accepted receipt exactly once, 0.903 seconds after consent. Twilio reported delivery, Supabase confirmed sign-in for the same recipient within 16 seconds of consent, and the preview showed Create room. Repeat this check after sender changes and keep phone numbers and codes out of the verification record.

## Original pilot record

| Evidence | Value |
| --- | --- |
| Run | `bdf8b8db-c9fc-4bc0-b104-2ab3e9c7d200` |
| Source bases | Ogentic `51034c4b742a130bc87b2f1c88e441824e650ccc` and Gambit `04df5b41c5b0ecb6676ac628a0a4cc40a6453663` |
| Graph SHA-256 | `b7c4dee6b0456b96b86ad4c460878ef6aadb5c5f3315c72d75d92344bc5f7ed4` |
| First draft candidate | Commit `7255ef1f865925ce7b2df0bbc284d48dc0473672`, tree `593fcfa6fdf247c827d898cda320a9d0d79e113b` |
| Served local SPA SHA-256 | `71ab54d7b97c7c2f6750b16202d2d25e7e4c7a44663f60572fdd2751889007ed` over sorted asset paths, NUL separators and bytes |
| Database change | `20261216230736_gambit_preview_runtime.sql` tested against a disposable PostgreSQL 17 instance with Auth fixtures |
| Game API ZIP SHA-256 | `6ba20749e4f886391923b7016ff0294865ef7d034245fa004eae298320c431b2` |
| Match workflow ZIP SHA-256 | `1866a2d0c3928d874ad68971c6d416bc0bf0cdd3756ceb829dd9a3051f64bf16` |
| Runtime | React Router static SPA, Rust game rules and command handler, Rust Lambda Durable Functions coordinator, Supabase Auth, Postgres and Realtime. The local adapter uses test seats and memory. |

One local operator dispatched the coding agent and submitted scoped changes to a Bun worker. The worker owned the Git checkout, file digests, checks, commit and draft. The agent's read-only proposal produced the acceptance matrix. Most edits were supplied by coding agents via the worker's write and apply commands. No autonomous queue consumer or hosted Strands execution was exercised. The existing Rust ontology and component workers keep their file restrictions.

The worker ledger recorded one queue event at 23:03:42 UTC on December 16, 2026, one claim, 55 patch submissions, the first checked commit at 23:25:24, a linked draft eight seconds later and a local preview receipt at 23:25:45. The first checks became obsolete after further patches. The final five checks were recorded against one Git tree. The ledger measures elapsed time. It cannot separate operator effort, parallel work or time spent waiting for provider access. See the [prioritized follow-ups](roadmap.md#gambit-application-pilot).

### Verified and open

- [Gambit CI passed](https://github.com/th-m/gambit/actions/runs/49931351906). Both ARM64 ZIPs contained one static executable bootstrap and passed checksum verification. Their offline startup checks reached configuration validation.
- A separate disposable Supabase stack ran all three migrations. The compiled Rust handler accepted signed-in users through a local Lambda Runtime API fixture. Three independent trials saw a member receive the new revision via Realtime. A nonmember could not read it. Two Chromium sessions restored local Auth sessions from redirect fragments, created and joined a room, and reloaded the invitation. This exercised local Auth, PostgREST and Realtime. Email delivery and the AWS event path remain untested.
- Ogentic's first CI run failed during Amplify packaging. Its dependency tracer tried to parse the local TypeScript worker. The Projects adapter now finds the named Bun command in the local workspace manifest. A fresh Amplify package built successfully without the worker source.
- The preview passed TypeScript, the static build, CDK synthesis and 19 Rust tests, including 324 deterministic match scenarios. Local Chromium finished a mobile solo game and a two-browser mixed game, with the same outcome after reconnect. The latter uses API moves between browser assertions. Five test identities exercised a rejection, approval, a mission and duplicate submissions. The static site also passed a direct invitation-route reload.
- The database fixture checked duplicate creation, conflicts, replay and member-only revision access. A separate clean archive of the original main reproduced the legacy app's 43 failing tests and 21 TypeScript diagnostics. The new preview has independent scripts.
- A manual review caught role hints outside the closed card and a delayed Seer victory. Both were repaired through the worker. It also caught an empty generated workflow. The writer now rejects blank payloads and verifies that the planned sources exist when staging the checked tree.
- Local registration and the disposable binding tests do not create hosted membership. [Bind the project](gambit-project-binding.md) with the actual GitHub App, base protection and authorized editor UUID. The pilot used operator Git credentials for the draft.
- The AWS sandbox login had expired and the visible Gambit database was inactive. No shared database was resumed or migrated. Require an isolated preview, test users and redirect origins. Record the exact Amplify build, URL, Lambda versions, ZIP digests and live migration plus the signed-in browser and callback replay results. The legacy Netlify status belongs to a different build.
- A hosted interruption, automatic deployment reconciliation and a deliberately broken hosted preview followed by a bounded repair are still open. Each production release requires a reviewed graph export and a matching release record.

## Configure a local run

Start at a trusted Ogentic checkout with the pinned Bun, installed npm dependencies, Git, GitHub CLI and a clean fetch of the target's origin/main. Keep working credentials outside either checkout. Use a private absolute directory for OGENTIC_RUN_HOME with mode 0700. Save an operator-controlled gambit.json there. Set checkout to the absolute main clone and replace the placeholder editor with an authorized subject.

```json
{
  "repository": "th-m/gambit",
  "repositoryId": "961238056",
  "checkout": "/absolute/path/to/gambit",
  "editors": ["approved-editor-subject"],
  "paths": ["preview/", "backend/", "ogentic/", "infra/", "supabase/config.toml", "supabase/migrations/", "amplify.jsonc", ".bun-version", "package.json", "package-lock.json", ".gitignore", "PREVIEW.md", ".github/workflows/gambit-preview.yml"],
  "checks": {
    "rules": ["cargo", "test", "--manifest-path", "backend/Cargo.toml", "--workspace", "--locked"],
    "types": ["bun", "run", "preview:check"],
    "stack": ["bun", "run", "preview:synth"],
    "web": ["bun", "run", "preview:build"],
    "browser": ["bun", "run", "preview:test"]
  }
}
```

The operator must review the repository and check commands before running them. They execute local code with the host user's permissions. The file allowlist controls proposed changes. It cannot sandbox build scripts. Keep OGENTIC_RUN_HOME unset on hosted web servers. Locally the Projects components page checks the authenticated editor and same origin before enqueueing. The CLI is an operator tool and trusts its environment.

```sh
export OGENTIC_RUN_HOME="$HOME/.ogentic/runs"
export OGENTIC_REPOSITORY=th-m/gambit
export OGENTIC_ACTOR=approved-editor-subject
npm run application:run -- start gambit "Describe the preview change"
npm run application:run -- list gambit
# Set id to the returned run UUID. Use the returned worktree for npm ci --include=dev.
npm run application:run -- claim gambit "$id"
export OGENTIC_LEASE="$(cat "$OGENTIC_RUN_HOME/$id.lease")"
npm run application:run -- code gambit "$id" ogentic/acceptance.md "Update acceptance cases"
npm run application:run -- show gambit "$id"
```

The above example illustrates one step. Supply every planned source before the first check. Use `write gambit "$id" path` with complete file contents on stdin or `apply gambit "$id"` with a files array of path and content objects. The read-only coding agent cannot write directly. Keep the five-minute claim active with heartbeat between steps. Long child commands renew their claim. After expiry, claim the same ID again and reload the lease. The earlier token must fail. A new patch invalidates the prior tree's checks.

```sh
for check in rules types stack web browser
do
  npm run application:run -- check gambit "$id" "$check" || exit 1
done
npm run application:run -- commit gambit "$id"
npm run application:run -- pr gambit "$id"
# In the game checkout start bun run preview:local, then in Ogentic record readback.
npm run application:run -- local-preview gambit "$id" 4317
```

The local receipt verifies the served revision and asset digest and leaves the run in review. Repeating readback of the same build is idempotent. The pr action checks the remote repository ID and main tip, pushes the verified SHA and reconciles the same-repository draft. One explicit `repair gambit "$id" "reason"` reopens a draft for changes and fresh checks. A second repair requires review. No command in this flow promotes to production.
