# TanStack Start migration

Move the Ogentic web app to TanStack Start. Use typed routes throughout, build feature behavior on TanStack libraries, and make version-matched TanStack guidance available from a clean checkout.

## In scope

- Migrate `apps/ogentic/web`, including the public homepage, projects and ontology editor, API routes, local IDE launcher, and Storybook catalog. Preserve public paths and behavior.
- Use TanStack Router, Query, Form, and Table for the routing and feature behavior the app already needs. Build on the existing [feature compositions](feature-components.md) and shadcn/ui theme.
- Make the repo the source of truth for the skill setup in local development, Codex Cloud, and CI.

## Proposed route map

Use Start file routes, a registered router, and a generated `routeTree.gen.ts`. App navigation uses typed `Link`, `navigate`, and `redirect` calls. For example, the project list links to `to="/projects/$projectSlug/ontology"` with `params={{ projectSlug }}`. Validate incoming slugs and search parameters at runtime, and use the existing contracts to validate API input and output. [Next.js migration guide](https://tanstack.com/start/latest/docs/framework/react/migrate-from-next-js)

| Existing URL | Start route file under `src/routes/` | Owner | Parity to check |
| --- | --- | --- | --- |
| `/` | `index.tsx` | Public routes | SSR, metadata, `?demo=1`, and development-only demo data |
| `/projects` | `projects.index.tsx` | Auth and API | Membership list and signed-out redirect |
| `/projects/sign-in` | `projects.sign-in.tsx` | Auth and API | Validated `next` and `status`, magic link form and feedback |
| `/projects/:projectSlug/ontology` | `projects.$projectSlug.ontology.tsx` | Auth and API | Authenticated editor, role gates, draft history, and 404 behavior |
| `/auth/confirm` | `auth.confirm.ts` | Auth and API | GET callback for both `code` and `token_hash`, cookies, and safe return path |
| `/api/homepage` | `api.homepage.ts` | Public routes | GET payload, `?demo=1`, cache headers, and 502 behavior |
| `/api/projects/:projectSlug/ontology` | `api.projects.$projectSlug.ontology.ts` | Auth and API | GET, PUT, and POST payloads, authorization, `If-Match`, and conflict handling |
| `/ide` | `ide.tsx` | Public routes | Local hostname redirect and IDE iframe behavior |
| `/design-system` | `design-system.ts` | Public routes | Redirect to `/design-system/catalog/index.html` and serve the built catalog |

## Workstreams and handoffs

Use one migration branch and an isolated worktree or disjoint file ownership per agent. The integration agent records the Next SHA for comparison and rollback, then establishes the Start foundation. Each agent hands back changes, verification results, and any interface changes. Route owners edit their route files. The integration agent owns manifests, the lockfile, and generated route tree reconciliation. The Next baseline for this migration is `7c33ba2`.

| Agent | Files owned in the migration | Starts when | Hands off |
| --- | --- | --- | --- |
| **1. Platform and integration** | Root and web `package.json`, `package-lock.json`, Start Vite and TypeScript config, `src/router.tsx`, `src/routes/__root.tsx`, `app-spec.ts`, `harness-graph.json`, `.github/workflows/ontology.yml`, `amplify.jsonc`, `tools/amplify.mjs` | Immediately | Foundation SHA, route and script conventions, and the integrated build SHA |
| **2. Public routes and catalog** | Public routes in the route map, homepage readers and marketing components, IDE launcher, Storybook config and stories, `components.json` | Foundation SHA. Inventory and catalog review can start immediately. | Public route parity, actual ontology consumer paths, and the static catalog build |
| **3. Auth and project API** | Auth and Projects routes in the route map, Projects layout, session adapter, server functions, and ontology HTTP handlers | Foundation SHA. Define the editor read interface with Agent 4 immediately. | Typed project read, stable HTTP methods and payloads, and sign-out behavior |
| **4. Ontology editor** | `features/projects/edit-ontology/` | Foundation SHA and agreed project read interface. Work against fixture data while Agent 3 ports the server. | Shared ontology Query options and editor component ready for the Projects route |
| **5. TanStack skills** | Repo skill instructions and `tools/check-tanstack-skills.mjs`. Agent 1 wires package scripts and CI. | Bootstrap review immediately. Verify IDs once dependencies are pinned. | Catalog IDs, reproducible verification command, and fresh Codex Cloud task result |
| **6. Parity and release checks** | Web parity tests, test fixtures, and release evidence | Immediately against Next | The same checks run against Start, plus test results for the exact Amplify preview artifact |

```mermaid
flowchart TD
  foundation["Start foundation"] --> public["Public routes and catalog"]
  foundation --> auth["Auth and API"]
  foundation --> editor["Ontology editor"]
  foundation --> skills["Skill verification"]
  auth --> projects["Projects integration"]
  editor --> projects
  public --> preview["Release candidate preview"]
  projects --> preview
  skills --> preview
  parity["Baseline parity checks"] --> preview
  preview --> cutover["Cutover"]
```

## Implementation steps

### 1. Establish the foundation and baseline

1. Agent 6 captures representative Next responses and browser behavior using the route map. Record status, redirects, cache headers, JSON shape, and the states a user sees. Use a test Supabase project and independent browser sessions for authenticated checks. Save the Next deployment artifact or record how to rebuild it from the baseline SHA.
2. Agent 1 runs root `npm ci --include=dev` with Node 24 and loads the relevant installed Intent skills. Pin compatible Start, Router, Vite React plugin, `srvx`, Amplify Node adapter, and Storybook React Vite versions together. Share the lockfile and package installation before other agents change app code.
3. Set up Start in `apps/ogentic/web` with its own Vite config during migration. Configure `@`, `@contracts`, and `@features` aliases, root `.env.local` for development, and runtime Supabase settings. Add the generated file route tree, Router registration, root document, fonts and theme, and one `QueryClient` per SSR request. Seed the route files needed for typed links so the route agents can compile in isolation. Give the Start build its own typecheck entry while comparing it with the Next baseline. [Build from scratch](https://tanstack.com/start/latest/docs/framework/react/build-from-scratch) · [Router and Query integration](https://tanstack.com/router/latest/docs/integrations/query)
4. Build a minimal SSR page and server route. Serve the Vite fetch bundle and client assets through `srvx`. Package the Node entry with `@aws-amplifygen3/adapter-nodejs`, keeping the existing `apps/ogentic/web/.amplify` output. Verify the manifest and compute entry, then check that SSR, a server function, and a static asset work in Amplify preview on Linux ARM64. `tools/amplify.mjs` archives `HEAD` and caches by revision, so build and verify a committed SHA. Feature work can proceed after the local Start foundation works while the hosting check runs. [Start hosting](https://tanstack.com/start/latest/docs/framework/react/guide/hosting) · [Amplify Gen 3 CLI](https://docs.aws.amazon.com/cli/latest/reference/amplifygen3/create.html)

### 2. Migrate features in parallel

**Agent 2 moves the public routes and catalog.**

1. Have the homepage loader call a server function for published data, demo availability, and graph data. Reuse the existing homepage reader in `/api/homepage` and preserve its serialization and 502 response. Pass demo availability to the footer from loader data so the client bundle stays free of filesystem and server environment reads. Resolve `.homepage-demo.local.json` from the repo root even when Vite runs in the web workspace.
2. Move the IDE page and `/design-system` redirect. Keep `app.ogentic.localhost:4173` and `ide.ogentic.localhost:4174` because the IDE gateway's CORS and frame policy use those origins. Test the local redirect and health check on the actual ports, and verify the production IDE page renders its local-only state. Use typed navigation for app routes and a document load for the static catalog redirect.
3. Switch Storybook to `@storybook/react-vite`. Preserve its aliases, PostCSS, light and dark themes, and `publicDir: false`. Build to `public/design-system/catalog` before the app build copies the assets. Keep the Table sorting and pagination story as the reference for composed data tables. Set `rsc: false` in `components.json` and verify the catalog's assets load under their published path. [Storybook React with Vite](https://storybook.js.org/docs/get-started/frameworks/react-vite)

**Agent 3 ports auth and the project routes.**

1. Reuse `createOntologySession` around Start request and response cookies. Carry refreshed cookies through the current request and outgoing headers, including callback redirects. Keep `/projects/sign-in` reachable in the shared Projects layout. Guard private page loaders and authorize every private server function and HTTP handler independently. Preserve cookie attributes, the trusted callback origin, return-path validation, and private `no-store` headers.
2. Port magic link request, confirmation, and sign-out. Use the POST server functions' `.url` for native form submission and return a 303 after POST. Keep both `code` and `token_hash` confirmation flows and the existing user-facing status values. Redirect signed-out users to the typed sign-in route. Use `notFound()` for the same invalid or inaccessible project cases.
3. Port `GET`, `PUT`, and `POST` for the ontology endpoint using the existing shared request and response types, RPCs, and validators. Carry over body bounds, JSON and same-site checks, quoted `If-Match`, and HTTP status mapping. Extract the authorized read so the server function and GET handler share the same validation. The editor loader can call the server function directly during SSR. [Start server routes](https://tanstack.com/start/latest/docs/framework/react/guide/server-routes) · [Start server functions](https://tanstack.com/start/latest/docs/framework/react/guide/server-functions)

**Agent 4 migrates editor behavior.**

1. Agree with Agent 3 on `readProjectOntology({ data: { projectSlug } })` returning `OntologyOverview` or a typed failure. Agent 3 maps failures to redirects, a 404, or the existing error state. Agent 4 exposes `projectOntologyQueryOptions(projectSlug)` using `['project-ontology', projectSlug]`. The loader calls `queryClient.query` with `staleTime: 0` to authorize each navigation and seed the editor's cache. Use the same read service for SSR and refresh, with the existing HTTP endpoints available to callers.
2. Use the router's Query provider and scope editor form state to the project slug. Keep the save and enqueue mutations typed with `SaveOntologyDraft` and `EnqueueOntologyJob`, along with stale-draft recovery, 2-second job and 15-second PR polling, and unsaved file edits during refetch. Invalidate private queries or discard the client state when sign-out completes. Keep Form for editor fields and validation and shadcn for controls. Only add further TanStack libraries when a shipped feature needs one.

### 3. Integrate and verify the candidate

1. Agent 1 integrates the public work independently. Merge the auth/API and editor changes together once both sides compile against the agreed query and read interfaces. Regenerate `routeTree.gen.ts` from the combined tree and exercise typed links across workstreams.
2. Point the ontology bindings in `app-spec.ts` at the active Start consumers before retiring their Next counterparts. Preserve the `VerifiedEntity` compatibility pins in the actual DB, API, and UI consumers, which `tools/test-ontology-compatibility.ts` checks by file. Update the authored framework and runtime facts in `harness-graph.json`. Refresh deployed graph facts and source links at release using a forward data update with the verified code SHA. [Ontology workflow](ontology-workflow.md)
3. Wire the root `dev`, `build`, `start`, and Amplify commands to Start. In `.github/workflows/ontology.yml`, replace `next typegen` with route generation through the Start Vite build before strict `tsc --noEmit`. Keep the path to the web TypeScript config used by the ontology compatibility check. Update the README and feature guide.
4. Run the checks below from a clean install. Verify route parity in the integrated SSR build, then remove Next dependencies, config, and superseded files. Rebuild and test the final committed bundle in Amplify preview. Promote the verified artifact through the existing release workflow once it passes. Roll back using the known-good Next artifact if deployment or auth checks fail.

| Gate | Evidence Agent 6 records |
| --- | --- |
| Typed routes | Strict TypeScript passes with the freshly generated tree. Misspelled paths, missing slug params, and invalid search values fail compile-time checks. |
| Public app | SSR metadata and content, `?demo=1` in development, `/api/homepage` payload and 502, IDE on its expected origins, catalog HTML and assets, and direct load and back/forward navigation match the baseline. |
| Sessions and APIs | Signed-out deep link returns to the requested project after sign-in. Check both callback variants, refresh cookies on redirects, logout, role gates, project isolation, cache headers, and API validation and conflict statuses. |
| Editor | Run the save, stale save, verify, and PR flows against a test project. Switch between projects and confirm drafts and query results stay scoped to the correct project. |
| Contracts and build | `npm run check:ontologies`, `npm run check:app-specs`, `npm run test:app-specs`, `npm run check:harness-graph`, `npm run test:harness-graph`, and the existing ontology compatibility job pass. Record the Linux ARM64 preview artifact and tested Git SHA. |

### Verification results

- All 34 app-spec tests passed. The generated route tree matches the 11 route files, and the lockfile passed an offline npm install dry run.
- All six route tests passed against a production SSR bundle built with cached dependencies. The probe used older Supabase and shadcn versions, and the pinned Form library was unavailable. Separate checks covered signed-in editor SSR, cached-route authorization, and the isolated Amplify compute bundle.
- A clean install with the pinned dependencies, the full catalog build, a fresh Codex Cloud task, and live Amplify preview still need verification. The local npm and Rust caches lack required packages, and Docker access is unavailable. Update the published Supabase graph provenance once the Start release SHA is available.

## TanStack skills in every checkout

The root manifest already declares `@tanstack/intent` and `@tanstack/cli`, and `intent.skills` allows `@tanstack/*`. `AGENTS.md` already tells agents to list and load guidance before editing. Keep these settings and commit the dependency changes in `apps/ogentic/web/package.json` and `package-lock.json`. Intent reads skills from the versions installed in the workspace. [Intent setup](https://tanstack.com/intent/latest/docs/getting-started/quick-start-consumers)

**Agent 5 verifies local and CI discovery.** Run these commands from the checkout root with Node 24. Use the catalog to select the IDs for the Start migration and Router type safety, and load those IDs. Use the installed Form, Query, and Table guidance when listed, and document version-matched official references for any package release without a matching skill.

```sh
npm ci --include=dev
npm exec --no -- intent list --json
npm exec --no -- intent load '@tanstack/react-start#lifecycle/migrate-from-nextjs'
npm exec --no -- intent load '@tanstack/router-core#router-core/type-safety'
npm run check:tanstack-skills
```

**Agent 5 verifies Codex Cloud discovery.** Put root `npm ci --include=dev` and the same check in the saved environment's Install script. Rebuild and republish after lockfile changes because repository refresh preserves installed dependencies. Confirm both skills load in a fresh task. `AGENTS.md` gives agents a tracked entry from checkout. A minimal `.agents/skills/ogentic-tanstack/SKILL.md` can point to the same bootstrap when an agent needs a skill-list entry before install. [Codex Cloud environments](https://learn.chatgpt.com/docs/environments/cloud-environments)

Have Agent 1 register a root `check:tanstack-skills` command from Agent 5's implementation. Run it after `npm ci` in CI and cloud setup so dependency updates that remove the required guidance surface immediately.

**Verification pending.** The skill IDs were verified in the pinned package payloads. A clean install is needed to run the pinned Intent CLI against the catalog in this checkout and in a fresh Cloud task.

## Working assumption

The workstreams assume version-matched skills for Ogentic's dependencies in each environment. Distributing the full TanStack plugin catalog is a separate scope choice.
