import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

const container = process.env.OGENTIC_TEST_DB_CONTAINER;
const publishableKey = process.env.OGENTIC_TEST_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.OGENTIC_TEST_SUPABASE_SECRET_KEY;
const endpoint = new URL(process.env.OGENTIC_TEST_SUPABASE_URL ?? "http://invalid");
assert.ok(container && publishableKey && secretKey, "Run through the local Supabase integration harness");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname), "Expected a local Supabase endpoint");

async function request(path, { method = "GET", key = publishableKey, token, body } = {}) {
  const headers = { apikey: key };
  const bearer = token ?? (key.startsWith("eyJ") ? key : undefined);
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(new URL(path, endpoint), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, data: await response.json() };
}

async function createUser() {
  const email = `ogentic-api-${randomUUID()}@example.com`;
  const password = randomUUID();
  const created = await request("/auth/v1/admin/users", {
    method: "POST", key: secretKey, body: { email, password, email_confirm: true },
  });
  assert.ok(created.status === 200 || created.status === 201, `Creating a test user returned ${created.status}`);
  const signedIn = await request("/auth/v1/token?grant_type=password", {
    method: "POST", body: { email, password },
  });
  assert.equal(signedIn.status, 200, "Test user should be able to sign in");
  assert.match(created.data.id, /^[a-f0-9-]{36}$/i, "Expected an Auth user ID");
  assert.equal(typeof signedIn.data.access_token, "string", "Expected a user JWT");
  return { id: created.data.id, token: signedIn.data.access_token };
}

const [owner, other] = await Promise.all([createUser(), createUser()]);
execFileSync("docker", [
  "exec", "-i", container, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1",
  "-v", `owner_id=${owner.id}`, "-v", `other_id=${other.id}`,
], {
  input: `
    begin;
    create table public.ogentic_test_api_documents (
      title text primary key,
      owner_id uuid not null
    );
    alter table public.ogentic_test_api_documents enable row level security;
    revoke all on public.ogentic_test_api_documents from public, anon, authenticated;
    grant select on public.ogentic_test_api_documents to authenticated;
    create policy documents_owner on public.ogentic_test_api_documents
      for select to authenticated using ((select auth.uid()) = owner_id);

    insert into public.ogentic_test_api_documents (title, owner_id)
      values ('Owner document', :'owner_id'), ('Other document', :'other_id');

    create function public.ogentic_test_api_count_documents()
    returns integer
    language sql stable security invoker
    set search_path = ''
    as $$
      select count(*)::integer from public.ogentic_test_api_documents;
    $$;
    revoke execute on function public.ogentic_test_api_count_documents() from public, anon, authenticated;
    grant execute on function public.ogentic_test_api_count_documents() to authenticated;

    notify pgrst, 'reload schema';
    commit;
  `,
});

async function afterSchemaReload(path, options) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const result = await request(path, options);
    if (!["PGRST202", "PGRST205"].includes(result.data?.code)) return result;
    await setTimeout(250);
  }
  throw new Error("PostgREST did not load the fixture schema");
}

const tablePath = "/rest/v1/ogentic_test_api_documents?select=title";
const ownerRows = await afterSchemaReload(tablePath, { token: owner.token });
assert.equal(ownerRows.status, 200, "Owner table read");
assert.deepEqual(ownerRows.data, [{ title: "Owner document" }]);
const otherRows = await request(tablePath, { token: other.token });
assert.equal(otherRows.status, 200, "Other user table read");
assert.deepEqual(otherRows.data, [{ title: "Other document" }]);

const rpcPath = "/rest/v1/rpc/ogentic_test_api_count_documents";
const allowed = await afterSchemaReload(rpcPath, { method: "POST", token: owner.token, body: {} });
assert.equal(allowed.status, 200, "Authenticated RPC");
assert.equal(allowed.data, 1, "The invoker's RLS applies inside the RPC");
const denied = await request(rpcPath, { method: "POST", body: {} });
assert.ok([401, 403].includes(denied.status), `Anonymous RPC returned ${denied.status}`);
assert.equal(denied.data.code, "42501", "Anonymous RPC should fail its EXECUTE grant check");
console.log("Supabase Data API table RLS and RPC authorization verified");
