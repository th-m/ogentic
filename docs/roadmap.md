# Ogentic AI Harness Roadmap

Make Ogentic a cloud AI harness built on Strands. Give every run the project’s versioned goals, constraints and connected infrastructure context so teams can develop, ship and improve their applications through Ogentic.

## In scope

- **Cloud harness.** Use Strands to run Ogentic agents in the cloud. Give each run versioned project intent and infrastructure context across applications, environments and components, with source references that show where the context came from. Carry forward the work planned for AWS Threads integration. [Strands Agents](https://strandsagents.com/)

- **User Analytics.** Add a top-level section for usage and goals. Start with Ogentic’s own usage. Connect PostHog, Google Analytics and additional providers through a shared event and goal model.

- **Design and analysis skills.** Refine the skills for UI design, infrastructure design, ontology design and analytics interpretation.

- **Development and CI/CD.** Compare changes against the component reference in Ogentic Supabase and test compatibility against the published contract. Give each component its own Semantic Versioning (SemVer) release history. Bump major for breaking changes, minor for additive changes and patch for performance changes, secret changes and redeploys.

- **Agentic pages.** Give each top-level section a dedicated agent. Let people and agents use the same validated actions with the current page context. Use Builder’s starter as a reference for page actions and SoundSculpt’s component registry as a reference for how components are registered and resolved. [Builder agent-native starter](https://github.com/BuilderIO/builder-agent-native-starter)

- **Terminal access.** Let users reach their Ogentic agent from their preferred terminal. Evaluate Rex and Tailscale as bridging options.

- **Tenant connections.** Let teams connect their own AWS accounts, GitHub repositories and Supabase projects. Keep component references in Ogentic’s Supabase project. Write generated and edited files to the tenant’s selected repository.

- **Factory repair loops.** Route deployment logs and component traces to the agent so it can make a fix and rerun the relevant checks. Use Playwright failure evidence to drive the same cycle for frontend work. [Playwright Trace Viewer](https://playwright.dev/docs/trace-viewer)

## First milestone

**One component from intent to preview.** Use one Ogentic-owned component in a preview environment. A user starts in Projects, and the hosted Strands agent reads the recorded intent, the environment and the published component reference before proposing a pull request. The user can trace the contract check and preview outcome to the commit that ran.

**Run context.** Pin the intent and project graph revision, component reference, target environment, resolved infrastructure references and Git base when a run starts. Show where those inputs came from and flag a mismatch between declared and observed infrastructure. Use the same versioned Protobuf graph contracts for Ogentic and tenant projects. Validate decoded data, relationships and port schemas before passing context to the agent, and use Effect for typed workflow failures. [Harness graph contract](https://github.com/th-m/ogentic/blob/7c33ba2551227bf8b83900524f979d05e7795eee/docs/harness-graph.md)

**Cloud hosting candidate.** Evaluate the TypeScript Strands Harness SDK on Amazon Bedrock AgentCore Runtime. Prove that the Projects page can stream a run and reconnect to it, and that evidence survives a runtime session ending. Keep the planned AWS Threads integration tied to the same run and graph contracts. [Strands TypeScript deployment guide](https://strandsagents.com/docs/user-guide/sdk/deploy/deploy_to_bedrock_agentcore/typescript/index)

**Candidate component.** Use the homepage hero’s “Explore the graph” action. A seeded preview would show that a visitor can open the graph and inspect the Supabase data reader. A broken link to the graph gives Playwright a focused failure the agent can diagnose and fix. [Homepage hero](https://github.com/th-m/ogentic/blob/7c33ba2551227bf8b83900524f979d05e7795eee/apps/ogentic/web/components/hero.tsx#L25-L53) · [Homepage graph and provider references](https://github.com/th-m/ogentic/blob/7c33ba2551227bf8b83900524f979d05e7795eee/apps/ogentic/web/harness-graph.json#L14-L67)

**Existing workflow and remaining work.** Ogentic already verifies ontology changes against a Git base and checks consumers. The Amplify preview command runs separately. The existing release reporter checks a merged commit, so a pull request preview needs its own build and test receipt tied to the artifact and commit. The pilot also needs a preview trigger, seeded data and a deploy identity scoped to preview. [Ontology workflow](https://github.com/th-m/ogentic/blob/7c33ba2551227bf8b83900524f979d05e7795eee/docs/ontology-workflow.md#L3-L9) · [Amplify preview command](https://github.com/th-m/ogentic/blob/7c33ba2551227bf8b83900524f979d05e7795eee/tools/amplify.mjs#L29-L108) · [Release reporter](https://github.com/th-m/ogentic/blob/7c33ba2551227bf8b83900524f979d05e7795eee/tools/record-ontology-deployment.ts#L5-L30)

**One automatic preview rerun.** After the agent commits a fix to the same pull request branch, it starts one fresh preview and reruns the failing check. If that attempt fails, the run stops and shows the latest failure, the patch and the evidence for review.

**Pilot acceptance.** A user can see the pinned run inputs, pull request, compatibility result and preview for the tested commit in Projects. A seeded Playwright failure produces a trace, a patch and exactly one automatic fresh preview that runs the same check. A second failure or a failure that needs provider or credential changes shows the evidence for handoff. Verify that the pilot identity can deploy only to preview.

## Gambit application pilot

The [local run report and operator guide](gambit-pilot.md) tracks the first tenant game. A local worker produced [Gambit draft 5](https://github.com/th-m/gambit/pull/5) and a browser-tested, loopback-only build. The hosted Strands milestone and hosted game acceptance remain open. The first run took 22 minutes from queue to local preview receipt. This is elapsed time for one run with concurrent human and agent work.

| Priority | Observation and impact | Owner and next acceptance check |
| --- | --- | --- |
| P0 | One run could build locally but could neither bind a live editor nor deliver a hosted URL. AWS sign-in expired and the only visible Gambit database was inactive. The GitHub App and control-plane editor mapping were unverified. | Tenant connections. Before work starts, show a renewable readiness report for the intended account, App installation, protected branch, project membership, isolated database and callback origins. Prove expiry and recovery without changing targets. |
| P0 | Provisioning and evidence collection remain separate from the worker. A local artifact receipt cannot establish that the cloud runs the checked code. | Delivery. Bind stack, Amplify build, function versions and migration to one commit. Resume after a lost response without another deployment. Require a real signed-in, mixed game and duplicate-event replay at that URL. |
| P1 | One operator coordinated 55 patch submissions and five final check invocations. A zero-byte workflow reached the workspace before review caught it. | Worker. Keep the new empty-file and planned-path checks. Add a managed queue consumer, immutable step evidence, a clean checkout and check scheduling by tree. Prove one trace-driven repair, then stop on a second failure. |
| P1 | The old app and the preview have different build paths. The old suite produced the same 43 failures and 21 TypeScript diagnostics on the base and candidate. | Verification. Store a baseline per target, identify new regressions and label the preview actually under test. Prevent unrelated successful deploy checks from supplying the preview receipt. |

### Gambit lobby and recovery

The [worker report](gambit-pilot.md#lobby-and-recovery) separates the checked source, the hosted sandbox and the human sign-in check. Preview graph v6 pins [Gambit #11](https://github.com/th-m/gambit/pull/11) at merge commit `0b10d68`. The [production manifest](https://github.com/th-m/gambit/blob/0b10d68939f3465d83433db29b224048a3c3d1dc/harness/projects/gambit/manifest.json) and the [owner release ledger](local-graph-release.md) distinguish a graph merge from an active deployment.

| Priority | Observed friction and recovery | Owner and next acceptance check |
| --- | --- | --- |
| P0 | The connected database account did not include the selected project. Two CLI link attempts returned HTTP 502. Checking the existing project through the management API took about two minutes. | Provider integration. Compare the project ref with the stack, verify read access and the last migration, then refuse a mismatched project before writing. Exercise a failed link with an authenticated fallback. |
| P1 | The pinned offline Bun image tag was missing. Verifying a cached image with the same Bun version and repeating the signed hook fixture took about a minute. | Verification. Check the three offline images, runtime versions, loopback ports and isolation up front. Run the Auth fixtures without a provider connection or paid messages. |
| P1 | Two late browser scenarios required another full check of the assembled source. The first partial run was stopped after about 50 seconds. | Worker. Collect file inventories from each contributor before freezing a candidate. Test a delayed submission and ensure no earlier passing check can be reused against a different tree. |
| P1 | A local readback and a hosted build write to the same output directory. Separate build directories keep the local proof reproducible. | Delivery. Verify both manifests and artifact digests from one source commit and reject any upload that includes local test identities. |

### Gambit theme pilot

[Gambit #8](https://github.com/th-m/gambit/pull/8) reached the AWS sandbox at `9e62ef1`. Each of the four worlds completed a match with a Google host and seven guests. Across 24 ballots, each of the 140 recorded votes corresponded to one voter and one commit per ballot. A fifth match finished with a solo host and four bots. All five durable executions succeeded.

The times below are approximate observations from one run. The final column lists checks still open for Ogentic.

| Priority | Observed friction and recovery | Owner and next acceptance check |
| --- | --- | --- |
| P1 | Occupied ports 4317 and 4318 blocked Playwright. Adding support for an isolated pair, 4417 and 4418, took about one minute. | Worker. Run two previews concurrently. Verify that each browser suite and receipt uses its own web and API ports and that stopping one leaves the other running. |
| P1 | AWS CLI 2.37.9 did not recognize `amplifygen3`. Extracting CLI 2.44.3 locally from a signed package restored the command in about two minutes. | Delivery. Check command availability before building, report the executable path and version, and verify recovery on a clean runner without changing the system CLI. |
| P1 | The CDK template checked for a bootstrap parameter absent from the sandbox. The operator compared it with the deployed stack and removed the generated bootstrap check for the prebuilt packages. | Delivery. Support prebuilt packages explicitly in synthesis. Compare resources with the existing stack and reject unexpected replacements before deploying. |
| P1 | Direct Auth requests previously bypassed the consent page. The [deployed Send SMS hook](gambit-pilot.md#preview-sms-verification) now rejects them without a fresh receipt. | Identity. Include the isolated Auth hook test and a hosted refusal check in the release workflow for future phone sign-in changes. |
| P1 | An eight-player test failed because CSS uppercased the winner text. Embedded SVG data URLs coincided with a 2 GB Playwright trace. Diagnosis took about three minutes. The preview switched to blob URLs and the eight-seat rerun passed. | Verification. Check the winner across all eight screens independently of capitalization. Force one failure, record the new trace size and confirm the trace still identifies the failing seat and action. |
| P2 | The text worker applied more than 50 files without hitting a limit. Compact WebP images and grouped inline SVGs passed checksum verification and kept the local preview under its 100-file cap. | Worker. Report the emitted file count before preview verification. Exercise the 100-file boundary and confirm that changing one served asset invalidates the receipt. |

## Proposed milestones after the pilot

2. **Versioned component releases.** Compare the candidate to its registered reference in Ogentic Supabase. Check Protobuf, graph ports and existing consumers. CI reports the reason for the version bump, validates the current Git base, and records the released version, artifact and environment. Show that an additive change passes existing consumers and a breaking change waits for reconciliation.

3. **Deployment repair.** Extend the preview loop from Playwright to deployment failures. Send scoped logs and component traces for the failed run to the agent and test the proposed fix in the same pull request. Show that the run links the failed deployment, the patch and the fresh preview. A production failure can start the same repair flow, and the repaired release follows the normal production policy. [Strands Factory](https://strandsagents.com/blog/introducing-strands-factory/)

4. **Tenant connections.** Connect a tenant’s AWS account, GitHub repository and Supabase project. Keep component references in Ogentic Supabase and put file writes on a branch in the tenant’s selected repository. Before enabling writes, verify which provider resources, component, repository and branch are in scope. Use two tenants to verify that resource discovery, reads, writes and revocation apply to the intended project.

5. **Page agents and terminal access.** Extend the Projects pilot to Design System, IDE, App Platform, User Analytics and future top-level pages. Give each section a dedicated agent. The page and agent use the same validated actions with the current page and selection. Show that the primary action on each page has the same permissions and outcome from either entry point. Give any terminal an authenticated way to reconnect to the same cloud run. Evaluate Rex for terminal integration and Tailscale for private connectivity. Terminal work can proceed alongside tenant onboarding when the run interface is stable. [Builder starter](https://github.com/BuilderIO/builder-agent-native-starter) · [SoundSculpt Repository Atlas](https://github.com/sound-sculpt/mono-repo/blob/616d5d2174b0baceecad60afd2cc0208d6ff4e91/tools/library-dependency-atlas/README.md#L15-L37) · [SoundSculpt registry generator](https://github.com/sound-sculpt/mono-repo/blob/616d5d2174b0baceecad60afd2cc0208d6ff4e91/tools/shadcn/README.md#L19-L39)

6. **User Analytics.** Start capturing Ogentic usage in the pilot. Once the funnel is measurable, ship a top-level page with goals, reports and a read-only analytics agent. The first goal is the share of runs that reach a verified preview from recorded intent. One successful repaired run counts as one verified run and one repair attempt. Use PostHog for the product funnel and GA4 for acquisition, with the source shown beside each metric. Keep the event and goal catalog independent of provider mappings so more providers can be added. Tenant application analytics follows project access and provider connections. [PostHog API](https://posthog.com/docs/api) · [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1/basics)

Refine the UI, infrastructure, ontology and analytics skills as their workflows land. Give each skill examples and checks drawn from actual work, such as a keyboard interaction, a deployment plan, a contract change or a goal report.

## Production approval and versioning

**Production approval.** Eligible compatible releases may promote automatically. Breaking changes, infrastructure changes and secret rotations require human approval. Every promotion uses current checks for the exact commit and artifact being deployed. Evidence from an earlier pull request preview can carry forward only when it covers that candidate. The production release record includes the commit, component version, environment and deployment result.

**Release identity.** The proposed rule gives an explicitly requested redeploy a new patch version, even when it uses the same artifact. A repeated request or infrastructure retry of the same release reuses its identity and version. A preview rerun stays with the original run. Only a successful deployment advances the environment’s deployed version.

| Example from component version `1.4.2` | Version | Production approval |
| --- | --- | --- |
| Compatible performance improvement | `1.4.3` | Can promote automatically when eligible |
| Compatible new field | `1.5.0` | Can promote automatically when eligible |
| Published contract breaks | `2.0.0` | Required |
| Secret rotation with the same contract | `1.4.3` | Required |
| Infrastructure change | Use the contract impact to set the bump | Required |
| Explicit redeploy of the same artifact | `1.4.3` | Can promote automatically when eligible |
| Retry of a deployment request | Reuse the requested release | Carry forward the existing release decision |

When a release combines changes, use the highest applicable bump and apply the approval decision independently. Record secret references and rotation metadata in the release history. Test retries and simultaneous promotions against the same baseline so each new release gets one version.

## Open questions

No product scope questions remain for roadmap review. Confirm the pilot component, cloud host and terminal transport through the pilot and integration checks above.
