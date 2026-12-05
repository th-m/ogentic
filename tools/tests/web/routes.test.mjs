import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { resolve } from "node:path";
import { after, mock, test } from "node:test";
import { pathToFileURL } from "node:url";

const appOrigin = "https://ogentic.test";
const supabaseOrigin = "https://supabase.test";
const projectPath = "/projects/test-project/ontology";
const ontologyApi = `/api${projectPath}`;
const content = {
  headline: "Fixture homepage headline",
  product_summary: "A published product summary",
  audience_summary: "A published audience summary",
  cta_label: null,
  cta_url: null,
};
const user = {
  id: "10000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  app_metadata: {},
  user_metadata: {},
  created_at: "2026-01-01T00:00:00.000Z",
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
    case "/rest/v1/homepage_content":
      return Response.json([{ page_key: "home", ...content }]);
    case "/rest/v1/homepage_metrics":
    case "/rest/v1/homepage_testimonials":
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
    case "/rest/v1/rpc/ontology_save_draft":
      assert.deepEqual(await request.json(), { p_slug: "test-project", p_files: {}, p_expected_version: 1 });
      return Response.json({ code: "PT409", message: "Fixture stale draft" }, { status: 409 });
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

test("renders the published homepage and preserves the homepage JSON contract", async () => {
  const page = await call("/");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>Ogentic \| Application platform<\/title>/);
  assert.match(html, /Fixture homepage headline/);

  const response = await call("/api/homepage?demo=1");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { content, metric: null, testimonials: [], demoAvailable: false, demo: null });
});

test("returns 502 when published homepage data is unavailable", async (t) => {
  t.mock.method(console, "error", () => {});
  fixtureFetch.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }));

  const response = await call("/api/homepage");
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "Homepage data is temporarily unavailable." });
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

  const response = await call(ontologyApi);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { error: "Sign in to access this project." });
  assert.equal((await call("/api/projects/invalid--slug/ontology")).status, 404);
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

test("sets a private session cookie and enforces ontology draft write contracts", async () => {
  const search = new URLSearchParams({ token_hash: "fixture-token-hash", type: "email", next: projectPath });
  const callback = await call(`/auth/confirm?${search}`);
  assert.equal(callback.status, 307);
  assert.equal(new URL(callback.headers.get("location"), appOrigin).pathname, projectPath);
  assert.equal(callback.headers.get("cache-control"), "private, no-store");
  const cookies = callback.headers.getSetCookie().filter((value) => !/Max-Age=0/i.test(value));
  assert.ok(cookies.some((value) => /-auth-token=/.test(value) && /HttpOnly/i.test(value) && /Secure/i.test(value)));
  const headers = { cookie: cookies.map((value) => value.split(";")[0]).join("; "), "content-type": "application/json" };

  const missingVersion = await call(ontologyApi, { method: "PUT", headers, body: '{"files":{}}' });
  assert.equal(missingVersion.status, 428);
  const versionedHeaders = { ...headers, "if-match": '"1"' };
  const invalidBody = await call(ontologyApi, { method: "PUT", headers: versionedHeaders, body: "{}" });
  assert.equal(invalidBody.status, 422);
  const conflict = await call(ontologyApi, { method: "PUT", headers: versionedHeaders, body: '{"files":{}}' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.headers.get("cache-control"), "private, no-store");
});
