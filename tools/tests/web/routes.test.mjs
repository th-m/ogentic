import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, mock, test } from "node:test";
import { pathToFileURL } from "node:url";
import { decodePlatformConfiguration } from "../../../apps/ogentic/web/src/platform/verified-configurations.ts";

const appOrigin = "https://ogentic.test";
const supabaseOrigin = "https://supabase.test";
const projectPath = "/projects/test-project/ontology";
const ontologyApi = `/v1${projectPath}`;
const draftName = "projects/test-project/ontology/draft";
const graphApi = "/v1/projects/test-project/componentGraph";
const graphName = "projects/test-project/componentGraph";
const operationId = "10000000-0000-4000-8000-000000000002";
const ontologyOperationId = "10000000-0000-4000-8000-000000000005";
const revisionId = "10000000-0000-4000-8000-000000000006";
const pullRequestUrl = "https://github.com/test/project/pull/5";
const activeCommit = "d".repeat(40);
const platformRevision = createHash("sha256").update(readFileSync(
  new URL("../../../harness/projects/ogentic-homepage/graph.json", import.meta.url),
)).digest("hex");
const content = {
  headline: "Fixture homepage headline",
  product_summary: "A published product summary",
  audience_summary: "A published audience summary",
  cta_label: null,
  cta_url: null,
};
const defaultHomepageRows = { content: [{ page_key: "home", ...content }], metrics: [], testimonials: [] };
let homepageRows = defaultHomepageRows;
const user = {
  id: "10000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  app_metadata: {},
  user_metadata: {},
  created_at: "2026-01-01T00:00:00.000Z",
};
const project = {
  id: "10000000-0000-4000-8000-000000000003", slug: "test-project", name: "Test project",
  repository: "test/project", base_branch: "main",
};
const graph = { nodes: [], relationships: [], dataSchemas: [] };
const updatedAt = "2026-01-01T00:00:00Z";
const graphJob = {
  id: operationId, kind: "verify", status: "queued", draft_version: 2, revision_id: null, report: null, error: null,
  pr_number: null, pr_url: null, pr_state: null, checks_state: null, created_at: updatedAt, updated_at: updatedAt,
};

function sessionReply() {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const claims = encode({ sub: user.id, aud: user.aud, role: user.role, exp: now + 3600, iat: now });
  const data = `${header}.${claims}`;
  const signature = createHmac("sha256", "test-fixture").update(data).digest("base64url");

  return Response.json({
    access_token: `${data}.${signature}`,
    refresh_token: "fixture-refresh-token",
    expires_in: 3600,
    token_type: "bearer",
    user,
  });
}

Object.assign(process.env, {
  NODE_ENV: "production",
  OGENTIC_WEB_ORIGIN: appOrigin,
  OGENTIC_SUPABASE_URL: supabaseOrigin,
  OGENTIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_fixture",
  OGENTIC_HOMEPAGE_SUPABASE_URL: supabaseOrigin,
  OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_fixture",
});

const fixtureFetch = mock.method(globalThis, "fetch", async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  assert.equal(url.origin, supabaseOrigin);

  switch (url.pathname) {
    case "/rest/v1/homepage_content": {
      assert.equal(request.method, "GET");
      assert.equal(request.headers.get("apikey"), "sb_publishable_test_fixture");
      assert.equal(request.headers.get("accept-profile"), "public");
      assert.equal(url.searchParams.get("page_key"), "eq.home");
      assert.equal(url.searchParams.get("select"), "page_key,headline,product_summary,audience_summary,cta_label,cta_url,published_at");
      return Response.json(homepageRows.content);
    }
    case "/rest/v1/homepage_metrics":
      assert.equal(url.searchParams.get("order"), "measured_on.desc,slug.asc");
      assert.equal(url.searchParams.get("is_demo"), "eq.false");
      return Response.json(homepageRows.metrics);
    case "/rest/v1/homepage_testimonials":
      assert.equal(url.searchParams.get("order"), "display_order.asc,slug.asc");
      assert.equal(url.searchParams.get("is_demo"), "eq.false");
      return Response.json(homepageRows.testimonials);
    case "/rest/v1/ogentic_graph_projects":
      return Response.json([]);
    case "/auth/v1/verify": {
      const body = await request.json();
      assert.equal(body.token_hash, "fixture-token-hash");
      assert.equal(body.type, "email");
      return sessionReply();
    }
    case "/auth/v1/token":
      assert.equal(url.searchParams.get("grant_type"), "pkce");
      return Response.json({ code: "flow_state_not_found", message: "Fixture expired code" }, { status: 400 });
    case "/auth/v1/user":
      return Response.json(user);
    case "/rest/v1/rpc/ontology_projects":
      return Response.json([
        { ...project, role: "editor" },
        { ...project, id: "10000000-0000-4000-8000-000000000004", slug: "another-project", name: "Another project", role: "viewer" },
      ]);
    case "/rest/v1/rpc/ontology_save_draft":
      assert.deepEqual(await request.json(), { p_slug: "test-project", p_files: {}, p_expected_version: 1 });
      return Response.json({ code: "PT409", message: "Fixture stale draft" }, { status: 409 });
    case "/rest/v1/rpc/ontology_project":
      assert.deepEqual(await request.json(), { p_slug: "test-project" });
      return Response.json({ project, role: "editor", draft: { files: {}, version: 2, updated_at: updatedAt }, jobs: [], revisions: [], releases: [] });
    case "/rest/v1/rpc/ontology_enqueue":
      assert.deepEqual(await request.json(), { p_slug: "test-project", p_kind: "open_pr", p_expected_version: 2, p_revision_id: revisionId });
      return Response.json({ ...graphJob, id: ontologyOperationId, kind: "open_pr", revision_id: revisionId });
    case "/rest/v1/rpc/component_graph_project": {
      const { p_slug } = await request.json();
      if (p_slug !== "test-project") return Response.json({ code: "PT404" }, { status: 404 });
      return Response.json({
        project, role: "editor", draft: { graph, version: 2, updated_at: updatedAt },
        jobs: [], revisions: [], component_revisions: [], releases: [], deployments: [{
          environment: "preview", revision_id: operationId, commit_sha: activeCommit, action: "record", activated_at: updatedAt,
        }],
      });
    }
    case "/rest/v1/rpc/component_graph_save_draft":
      assert.deepEqual(await request.json(), { p_slug: "test-project", p_graph: graph, p_expected_version: 1 });
      return Response.json({ graph, version: 2, updated_at: updatedAt });
    case "/rest/v1/rpc/component_graph_enqueue":
      assert.deepEqual(await request.json(), { p_slug: "test-project", p_kind: "verify", p_expected_version: 2, p_revision_id: null });
      return Response.json(graphJob);
    case "/rest/v1/rpc/ontology_get_job": {
      const { p_slug, p_id } = await request.json();
      assert.equal(p_slug, "test-project");
      if (p_id === ontologyOperationId) {
        return Response.json({ ...graphJob, id: ontologyOperationId, kind: "open_pr", status: "succeeded",
          revision_id: revisionId, pr_number: 5, pr_url: pullRequestUrl, pr_state: "open" });
      }
      return Response.json({ code: "PT404" }, { status: 404 });
    }
    case "/rest/v1/rpc/component_graph_get_job":
      assert.deepEqual(await request.json(), { p_slug: "test-project", p_id: operationId });
      return Response.json({ ...graphJob, status: "failed", report: {
        verified: false,
        diagnostics: [{ severity: "error", code: "missing-node", message: "A node is required.", path: "nodes" }],
      } });
    default:
      assert.fail(`Unexpected fixture request ${url.pathname}`);
  }
});
after(() => mock.restoreAll());

const serverEntry = process.env.OGENTIC_TEST_SSR_ENTRY;
const { default: app } = await import(serverEntry
  ? pathToFileURL(resolve(serverEntry)).href
  : new URL("../../../apps/ogentic/web/dist/server/server.js", import.meta.url).href);

function call(path, init) {
  return app.fetch(new Request(new URL(path, appOrigin), init));
}

test("rejects platform configurations the active runtime cannot serve", () => {
  assert.throws(() => decodePlatformConfiguration("homepage-page-config-v1", {
    label: "Homepage", page: "pages/other",
  }), /requires resource pages\/home/);
  assert.throws(() => decodePlatformConfiguration("homepage-reader-config-v1", {
    label: "Reader", pageKey: "other", dataApiId: "homepage-data-api", readTimeoutMs: 1000,
  }), /requires page key home/);

  const editorApi = { label: "Editor", database: "platform-postgres", auth: "project-auth", worker: "ontology-worker" };
  assert.deepEqual(decodePlatformConfiguration("ontology-api-config-v1", editorApi), editorApi);
  assert.throws(() => decodePlatformConfiguration("ontology-api-config-v1", {
    ...editorApi, database: "homepage-data-api",
  }), /requires database platform-postgres/);
  assert.throws(() => decodePlatformConfiguration("component-graph-api-config-v1", {
    ...editorApi, verifier: "ontology-worker",
  }), /requires component-graph-verifier/);
});

test("renders the published homepage and returns a named Page resource", async () => {
  const page = await call("/");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes(`data-platform-revision="${platformRevision}"`));
  assert.match(html, /<title>Ogentic \| Application platform<\/title>/);
  assert.match(html, /Fixture homepage headline/);

  const response = await call("/v1/pages/home");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    name: "pages/home", content: { headline: content.headline, productSummary: content.product_summary, audienceSummary: content.audience_summary },
    testimonials: [],
  });
  assert.equal((await call("/v1/pages/unknown")).status, 404);
});

test("returns AIP UNAVAILABLE when the homepage provider is unavailable", async () => {
  fixtureFetch.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }));

  const response = await call("/v1/pages/home");
  assert.equal(response.status, 503);
  const { error } = await response.json();
  assert.equal(error.status, "UNAVAILABLE");
  assert.equal(error.message, "Homepage data is temporarily unavailable.");
  assert.equal(error.details[0].reason, "HOMEPAGE_PROVIDER_UNAVAILABLE");
});

test("keeps homepage storage fields off the Page wire and preserves testimonial order and duplicates", async () => {
  const repeated = { quote: "A repeated story", attribution: "Fixture team" };
  const testimonials = [repeated, { quote: "A second story", attribution: "Another fixture team" }, repeated];
  homepageRows = {
    content: [{ ...defaultHomepageRows.content[0], published_at: "2026-12-04T00:00:00Z", cta_label: "Read more", cta_url: "#customers" }],
    metrics: [{ customer_count: 12, measured_on: "2026-12-04" }],
    testimonials,
  };
  try {
    const response = await call("/v1/pages/home");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      name: "pages/home",
      content: {
        headline: content.headline, productSummary: content.product_summary, audienceSummary: content.audience_summary,
        ctaLabel: "Read more", ctaUrl: "#customers",
      },
      metric: { customerCount: 12, measuredOn: "2026-12-04" },
      testimonials,
    });
  } finally {
    homepageRows = defaultHomepageRows;
  }
});

test("renders published stories while homepage copy is awaiting publication", async () => {
  homepageRows = {
    content: [], metrics: [{ customer_count: 12, measured_on: "2026-12-04" }],
    testimonials: [{ quote: "A published story", attribution: "Fixture team" }],
  };
  try {
    assert.equal((await call("/v1/pages/home")).status, 404);
    const response = await call("/");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /The homepage is awaiting publication/);
    assert.match(html, /A published story/);
    assert.match(html, /dateTime="2026-12-04"/i);
  } finally {
    homepageRows = defaultHomepageRows;
  }
});

test("reports invalid PostgREST homepage rows as a controlled AIP error", async () => {
  homepageRows = {
    ...defaultHomepageRows,
    content: [{ ...defaultHomepageRows.content[0], cta_label: "Read more" }],
  };
  try {
    const response = await call("/v1/pages/home");
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error.details[0].reason, "INVALID_HOMEPAGE_RESPONSE");
  } finally {
    homepageRows = defaultHomepageRows;
  }
});

test("retired HTTP routes are absent after the cutover", async () => {
  assert.equal((await call("/api/homepage")).status, 404);
  assert.equal((await call(`/api${projectPath}`)).status, 404);
});

test("redirects to the static catalog and renders the local-only IDE state in production", async () => {
  const catalog = await call("/design-system?path=/docs");
  assert.equal(catalog.status, 307);
  assert.equal(catalog.headers.get("location"), "/design-system/catalog/index.html?path=/docs");

  const ide = await call("/ide");
  assert.equal(ide.status, 200);
  assert.match(await ide.text(), /Local development only/);
});

test("preserves private deep-link redirects and unauthenticated API responses", async () => {
  const page = await call(projectPath);
  assert.equal(page.status, 307);
  assert.equal(page.headers.get("cache-control"), "private, no-store");
  const destination = new URL(page.headers.get("location"), appOrigin);
  assert.equal(destination.pathname, "/projects/sign-in");
  assert.equal(destination.searchParams.get("next"), projectPath);

  const componentRoute = "/projects/test-project/components";
  const components = await call(componentRoute);
  assert.equal(components.status, 307);
  const componentSignIn = new URL(components.headers.get("location"), appOrigin);
  assert.equal(componentSignIn.pathname, "/projects/sign-in");
  assert.equal(componentSignIn.searchParams.get("next"), componentRoute);

  const response = await call(ontologyApi);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const { error } = await response.json();
  assert.equal(error.status, "UNAUTHENTICATED");
  assert.equal(error.message, "Sign in to access this project.");
  assert.equal((await call("/v1/projects/invalid--slug/ontology")).status, 404);
});

test("keeps failed callback redirects on the app origin", async () => {
  const response = await call("/auth/confirm?code=expired&next=https%3A%2F%2Fexample.test");
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const destination = new URL(response.headers.get("location"), appOrigin);
  assert.equal(destination.origin, appOrigin);
  assert.equal(destination.pathname, "/projects/sign-in");
  assert.equal(destination.searchParams.get("next"), "/projects");
  assert.equal(destination.searchParams.get("status"), "expired");
});

async function signedInHeaders() {
  const search = new URLSearchParams({ token_hash: "fixture-token-hash", type: "email", next: projectPath });
  const callback = await call(`/auth/confirm?${search}`);
  assert.equal(callback.status, 307);
  assert.equal(new URL(callback.headers.get("location"), appOrigin).pathname, projectPath);
  assert.equal(callback.headers.get("cache-control"), "private, no-store");
  const cookies = callback.headers.getSetCookie().filter((value) => !/Max-Age=0/i.test(value));
  assert.ok(cookies.some((value) => /-auth-token=/.test(value) && /HttpOnly/i.test(value) && /Secure/i.test(value)));
  return { cookie: cookies.map((value) => value.split(";")[0]).join("; "), "content-type": "application/json" };
}

test("sets a private session cookie and enforces AIP ontology draft write contracts", async () => {
  const headers = await signedInHeaders();
  const path = `${ontologyApi}/draft?updateMask=files`;
  const patch = (body, extraHeaders = {}) => call(path, { method: "PATCH", headers: { ...headers, ...extraHeaders }, body: JSON.stringify(body) });
  const missingVersion = await patch({ name: draftName, files: {} });
  assert.equal(missingVersion.status, 400);
  assert.equal((await missingVersion.json()).error.details[0].reason, "DRAFT_ETAG_REQUIRED");
  const invalidBody = await patch({ name: draftName, etag: '"1"' });
  assert.equal(invalidBody.status, 400);
  const validBody = { name: draftName, etag: '"1"', files: {} };
  assert.equal((await patch({ ...validBody, name: "projects/other/ontology/draft" })).status, 400);
  assert.equal((await patch(validBody, { "sec-fetch-site": "cross-site" })).status, 403);
  const conflict = await patch(validBody);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.headers.get("cache-control"), "private, no-store");
  assert.equal((await conflict.json()).error.status, "ABORTED");
});

test("reads the ontology editor draft and opens a pull request for a project-scoped revision", async () => {
  const headers = await signedInHeaders();
  const read = await call(ontologyApi, { headers });
  assert.equal(read.status, 200);
  const { name, draft } = await read.json();
  assert.equal(name, "projects/test-project/ontology");
  assert.deepEqual(draft, { name: draftName, etag: '"2"', version: 2, updated_at: updatedAt, files: {} });

  const open = (revision) => call(`${ontologyApi}:openPullRequest`, {
    method: "POST", headers, body: JSON.stringify({ etag: '"2"', revision }),
  });
  const foreignRevision = await open(`projects/other/ontology/revisions/${revisionId}`);
  assert.equal(foreignRevision.status, 400);
  assert.equal((await foreignRevision.json()).error.details[0].reason, "VERIFIED_REVISION_REQUIRED");

  const queued = await open(`${name}/revisions/${revisionId}`);
  assert.equal(queued.status, 200);
  const operation = await queued.json();
  assert.equal(operation.name, `projects/test-project/operations/${ontologyOperationId}`);
  assert.equal(operation.done, false);
  const result = await call(`/v1/${operation.name}`, { headers });
  assert.equal(result.status, 200);
  const completed = await result.json();
  assert.equal(completed.done, true);
  assert.deepEqual(completed.response, {
    "@type": "type.googleapis.com/ogentic.api.v1.ProjectOperationResult", revisionId, pullRequestUrl,
  });
});

test("saves a component graph draft and reads an operation after validation", async () => {
  const headers = await signedInHeaders();
  const rendered = await call("/projects/test-project/components", { headers });
  assert.equal(rendered.status, 200);
  const html = await rendered.text();
  assert.match(html, /Component graph draft/);
  assert.match(html, /Active deployments/);
  assert.ok(html.includes(activeCommit.slice(0, 12)));
  assert.equal((await call("/v1/projects/other/componentGraph", { headers })).status, 404);
  const overview = await call(graphApi, { headers });
  assert.equal(overview.status, 200);
  const { name: graphResourceName, deployments } = await overview.json();
  assert.equal(graphResourceName, graphName);
  assert.equal(deployments[0].commit_sha, activeCommit);
  const currentDraft = await call(`${graphApi}/draft`, { headers });
  assert.equal(currentDraft.status, 200);
  assert.equal((await currentDraft.json()).etag, '"2"');
  assert.deepEqual(await (await call(`${graphApi}/revisions`, { headers })).json(), { revisions: [] });

  const name = `${graphName}/draft`;
  const saved = await call(`${graphApi}/draft?updateMask=graph`, {
    method: "PATCH", headers, body: JSON.stringify({ name, etag: '"1"', graph }),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { graph, version: 2, updated_at: updatedAt, name, etag: '"2"' });

  const queued = await call(`${graphApi}:verify`, {
    method: "POST", headers, body: JSON.stringify({ name: graphName, etag: '"2"' }),
  });
  assert.equal(queued.status, 200);
  const operation = await queued.json();
  assert.equal(operation.name, `projects/test-project/operations/${operationId}`);
  assert.equal(operation.done, false);
  const result = await call(`/v1/${operation.name}`, { headers });
  assert.equal(result.status, 200);
  const completed = await result.json();
  assert.equal(completed.done, true);
  assert.equal(completed.response.verificationPassed, false);
  assert.equal(completed.metadata.job.report.verified, false);
  assert.equal(completed.metadata.job.report.diagnostics[0].line, null);
});

test("lists only visible projects with an opaque page token", async () => {
  const headers = await signedInHeaders();
  const list = await call("/v1/projects?pageSize=1", { headers });
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "private, no-store");
  const first = await list.json();
  assert.deepEqual(first.projects.map(({ name }) => name), ["projects/test-project"]);
  assert.ok(first.nextPageToken);

  const next = await call(`/v1/projects?pageSize=1&pageToken=${encodeURIComponent(first.nextPageToken)}`, { headers });
  assert.equal(next.status, 200);
  const second = await next.json();
  assert.deepEqual(second.projects.map(({ name }) => name), ["projects/another-project"]);
  assert.equal(second.nextPageToken, undefined);
  assert.equal((await call(`${graphApi}/revisions?pageToken=${encodeURIComponent(first.nextPageToken)}`, { headers })).status, 400);
});

test("keeps local run controls and CLI outputs private to authenticated project editors", async () => {
  const headers = await signedInHeaders();
  const localOrigin = "https://app.ogentic.localhost:4173";
  const runPath = "/v1/projects/test-project/applicationRuns";
  const callLocal = (path, init) => app.fetch(new Request(new URL(path, localOrigin), init));
  const runHome = process.env.OGENTIC_RUN_HOME;
  const previousKey = process.env.OGENTIC_TEST_WEB_SECRET;
  const cwd = process.cwd();
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), "ogentic-web-runs-")));
  const workspace = join(fixture, "apps/ogentic/web");
  const components = "/projects/test-project/components";
  try {
    delete process.env.OGENTIC_RUN_HOME;
    assert.equal((await callLocal(runPath, { headers })).status, 404);
    assert.doesNotMatch(await (await callLocal(components, { headers })).text(), /Local application runs/);

    mkdirSync(join(fixture, "tools"));
    mkdirSync(join(fixture, "state"));
    mkdirSync(workspace, { recursive: true });
    writeFileSync(join(fixture, "package.json"), JSON.stringify({
      name: "ogentic-homepage",
      scripts: { "application:run": "bun --no-env-file --no-install tools/application-run.ts" },
    }));
    writeFileSync(join(fixture, "state/test-project.json"), "{}");
    writeFileSync(join(fixture, "tools/application-run.ts"), `
      import assert from "node:assert/strict";
      const [action, project, intent] = process.argv.slice(2);
      assert.ok(process.versions.bun);
      assert.equal(process.env.OGENTIC_RUN_HOME, ${JSON.stringify(join(fixture, "state"))});
      assert.equal(process.env.OGENTIC_ACTOR, ${JSON.stringify(user.id)});
      assert.equal(process.env.OGENTIC_REPOSITORY, "test/project");
      assert.equal(process.env.OGENTIC_TEST_WEB_SECRET, undefined);
      const run = {
        id: "pinned-run", project, repository: "test/project", intent: intent ?? "Existing run", status: "queued",
        base: "base-sha", graphDigest: "graph-sha", branch: "graph/pinned", updatedAt: "2026-01-01T00:00:00Z",
        checks: [{ name: "Build", passed: true, privateOutput: "hidden" }],
        pr: "https://github.com/test/project/pull/5?private=hidden", preview: "javascript:untrusted", lease: "hidden",
      };
      console.log(JSON.stringify(action === "list" ? [run] : run));
    `);
    process.chdir(workspace);
    process.env.OGENTIC_RUN_HOME = "state";
    process.env.OGENTIC_TEST_WEB_SECRET = "isolated";
    assert.equal((await call(runPath, { headers })).status, 404);
    assert.equal((await callLocal(runPath)).status, 401);
    assert.equal((await callLocal("/v1/projects/another-project/applicationRuns", { headers })).status, 403);
    assert.equal((await callLocal("/v1/projects/missing-project/applicationRuns", { headers })).status, 404);
    assert.match(await (await callLocal(components, { headers })).text(), /Local application runs/);

    const payload = { intent: "  Keep the heading 'Round complete'  ", actor: "other-user", repository: "other/project" };
    const post = (body, origin) => callLocal(runPath, {
      method: "POST", headers: { ...headers, ...(origin && { origin }) }, body: JSON.stringify(body),
    });
    assert.equal((await post(payload)).status, 403);
    assert.equal((await post(payload, appOrigin)).status, 403);
    assert.equal((await post({ intent: " ".repeat(4001) }, localOrigin)).status, 400);

    const list = await callLocal(runPath, { headers });
    assert.equal(list.status, 200);
    assert.equal(list.headers.get("cache-control"), "private, no-store");
    const [run] = await list.json();
    assert.equal(run.intent, "Existing run");
    assert.equal(run.base, "base-sha");
    assert.equal(run.graphDigest, "graph-sha");
    assert.equal(run.pr, pullRequestUrl);
    assert.equal(run.preview, undefined);
    assert.equal(run.lease, undefined);
    assert.deepEqual(run.checks, [{ name: "Build", passed: true }]);

    const start = await post(payload, localOrigin);
    assert.equal(start.status, 200);
    assert.deepEqual(await start.json(), { ...run, intent: payload.intent.trim() });
  } finally {
    if (runHome === undefined) delete process.env.OGENTIC_RUN_HOME;
    else process.env.OGENTIC_RUN_HOME = runHome;
    if (previousKey === undefined) delete process.env.OGENTIC_TEST_WEB_SECRET;
    else process.env.OGENTIC_TEST_WEB_SECRET = previousKey;
    process.chdir(cwd);
    rmSync(fixture, { recursive: true, force: true });
  }
});
