import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { bindProject, databaseTarget, validateIdentity, verifyGitHub } from "../bind-gambit.ts";

const identity = { editorId: randomUUID(), installationId: "81376254" };

test("rejects missing, placeholder or ambiguous identities and mismatched control planes", () => {
  for (const editorId of ["", "editor", "00000000-0000-0000-0000-000000000000", "11111111-1111-4111-8111-111111111111"]) {
    assert.throws(() => validateIdentity({ ...identity, editorId }));
  }
  for (const installationId of ["0", "12foo", "-11", "TBD", "99999999999999999999"]) {
    assert.throws(() => validateIdentity({ ...identity, installationId }));
  }
  const ref = "abcdefghijklmnopqrst";
  const api = `https://${ref}.supabase.co`;
  const direct = `postgresql://postgres:fixture@db.${ref}.supabase.co:5432/postgres`;
  const pooled = `postgresql://postgres.${ref}:fixture@aws-0-us-east-1.pooler.supabase.com:5432/postgres`;
  assert.equal(databaseTarget(api, direct).ssl.rejectUnauthorized, true);
  assert.equal(databaseTarget(api, pooled).port, 5432);
  for (const uri of [direct, pooled]) {
    assert.throws(() => databaseTarget(api, uri.replace(ref, "unrelated")));
    assert.throws(() => databaseTarget(api, uri.replace("5432", "6543")));
  }
  const failure = spawnSync(process.execPath, ["--no-env-file", "--no-install",
    fileURLToPath(new URL("../bind-gambit.ts", import.meta.url)), "--apply"], {
    encoding: "utf8",
    env: {
      OGENTIC_GAMBIT_INSTALLATION_ID: identity.installationId, OGENTIC_GAMBIT_EDITOR_ID: identity.editorId,
      OGENTIC_SUPABASE_URL: api, OGENTIC_COMPONENT_GRAPH_ADMIN_DATABASE_URL: direct.replace(ref, "unrelated"),
    },
  });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /matching Ogentic/);
  assert.doesNotMatch(failure.stderr + failure.stdout, /fixture|unrelated/);
});

test("requires the target repository, protected branch checks and active scoped App", () => {
  const evidence = {
    repo: { id: 961238056, full_name: "th-m/gambit", default_branch: "main", archived: false },
    base: { name: "main", protected: true, protection: { required_status_checks: { contexts: ["ontology-contracts"] } } },
    installation: { id: Number(identity.installationId), app_id: 9832, account: { login: "th-m" }, suspended_at: null,
      permissions: { contents: "write", pull_requests: "write", checks: "read" } },
  };
  const verify = (input) => verifyGitHub(input, "9832", identity.installationId, ["ontology-contracts"]);
  verify(evidence);
  verify({ ...evidence, base: { ...evidence.base, protection: { required_status_checks: { checks: [{ context: "ontology-contracts" }] } } } });
  for (const [field, mismatch] of [["repo", { id: 3 }], ["base", { protected: false }], ["base", { protection: {} }],
    ["installation", { id: 5 }], ["installation", { app_id: 2 }], ["installation", { suspended_at: "2026-01-01" }],
    ["installation", { permissions: { contents: "read" } }]]) {
    assert.throws(() => verify({ ...evidence, [field]: { ...evidence[field], ...mismatch } }));
  }
});

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const fixture = (path) => readFileSync(new URL(`../../supabase/${path}`, import.meta.url), "utf8");

test("onboarding against the real private schema is atomic, idempotent and visible to its editor", { timeout: 60000 }, async () => {
  const password = randomUUID();
  const id = docker("run", "--rm", "--detach", "-e", "POSTGRES_PASSWORD=" + password,
    "-p", "127.0.0.1::5432", "postgres:17.10-bookworm");
  let sql;
  try {
    const port = Number(docker("port", id, "5432/tcp").split(":").pop());
    assert.ok(Number.isInteger(port) && port > 0);
    sql = postgres({ host: "127.0.0.1", port, database: "postgres", user: "postgres", password, ssl: false, max: 2 });
    for (let tries = 0; tries < 60; tries++) {
      try { await sql`select 1`; break; }
      catch (error) { if (tries === 59) throw error; await delay(200); }
    }
    execFileSync("docker", ["exec", "-i", id, "psql", "-U", "postgres", "-X", "-v", "ON_ERROR_STOP=1"], {
      input: fixture("tests/ontology/postgres-bootstrap.sql") + "\n" + fixture("migrations/20261204173617_project_ontology.sql"),
    });
    await sql`alter table auth.users add email_confirmed_at timestamptz, add deleted_at timestamptz,
      add banned_until timestamptz, add is_anonymous boolean default false`;
    await sql`insert into auth.users (id) values (${identity.editorId})`;
    await assert.rejects(bindProject(sql, identity, true), /confirmed/);
    await sql`update auth.users set email_confirmed_at = now(), is_anonymous = true`;
    await assert.rejects(bindProject(sql, identity, true), /confirmed/);
    await sql`update auth.users set is_anonymous = false, banned_until = now() + interval '1 day'`;
    await assert.rejects(bindProject(sql, identity, true), /confirmed/);
    await sql`update auth.users set banned_until = null`;
    assert.equal(await bindProject(sql, identity, false), "would-create-project-and-editor");
    const count = async () => (await sql`select count(*)::int n from ontology_private.projects`)[0].n;
    assert.equal(await count(), 0);
    // A membership error must roll back creation of the associated project.
    await sql`alter table ontology_private.members add constraint fixture_failure check (false)`;
    await assert.rejects(bindProject(sql, identity, true), /fixture_failure/);
    assert.equal(await count(), 0);
    await sql`alter table ontology_private.members drop constraint fixture_failure`;
    const results = await Promise.all([bindProject(sql, identity, true), bindProject(sql, identity, true)]);
    assert.deepEqual(results.sort(), ["already-bound", "created-project-and-editor"]);
    assert.equal(await count(), 1);
    await sql.begin(async (tx) => {
      await tx`set local role authenticated`;
      await tx`select set_config('request.jwt.claim.sub', ${identity.editorId}, true)`;
      const [{ projects }] = await tx`select public.ontology_projects() projects`;
      assert.equal(projects.length, 1);
      assert.equal(projects[0].repository, "th-m/gambit");
      assert.equal(projects[0].role, "editor");
      await tx`select set_config('request.jwt.claim.sub', ${randomUUID()}, true)`;
      assert.deepEqual((await tx`select public.ontology_projects() projects`)[0].projects, []);
    });
    await assert.rejects(bindProject(sql, { ...identity, installationId: "81376255" }, true), /disagrees/);
    await sql`update ontology_private.members set role = 'viewer'`;
    await assert.rejects(bindProject(sql, identity, true), /Refusing/);
    assert.equal((await sql`select role from ontology_private.members`)[0].role, "viewer");
    await sql`update ontology_private.members set role = 'maintainer'`;
    assert.equal(await bindProject(sql, identity, true), "already-bound");
    assert.equal((await sql`select role from ontology_private.members`)[0].role, "maintainer");
    await sql`delete from ontology_private.members`;
    assert.equal(await bindProject(sql, identity, false), "would-add-editor");
    assert.equal(await bindProject(sql, identity, true), "added-editor");
    await sql`update ontology_private.projects set repository_id = 1`;
    await assert.rejects(bindProject(sql, identity, true), /disagrees/);
  } finally {
    try { await sql?.end({ timeout: 1 }); }
    finally { docker("rm", "--force", id); }
  }
});
