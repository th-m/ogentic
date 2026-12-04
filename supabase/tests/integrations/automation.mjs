import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const postgres = process.env.OGENTIC_TEST_DB_CONTAINER;
assert.ok(process.env.OGENTIC_TEST_SUPABASE_URL, "Expected the disposable Supabase API URL");
const api = new URL(process.env.OGENTIC_TEST_SUPABASE_URL);
assert.match(postgres ?? "", /^supabase_db_[a-z0-9_-]+$/i, "Expected the disposable Supabase database container");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(api.hostname), "Expected a loopback Supabase API URL");

const internalApi = process.env.OGENTIC_TEST_SUPABASE_INTERNAL_URL
  ?? `http://supabase_kong_${postgres.slice("supabase_db_".length)}:8000`;
const edgePath = "/functions/v1/ogentic-automation";
const cronUrl = new URL(edgePath, internalApi).href.replaceAll("'", "''");

function sql(input) {
  return execFileSync("docker", [
    "exec", "-i", postgres, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres",
  ], { input, encoding: "utf8", timeout: 15_000 }).trim();
}

async function waitFor(observe, timeout, interval, message) {
  const deadline = Date.now() + timeout;
  do {
    const result = await observe();
    if (result) return result;
    await delay(interval);
  } while (Date.now() < deadline);
  throw new Error(message);
}

function readQueue() {
  const output = sql(`
    select jsonb_build_object('id', msg_id::text, 'reads', read_ct, 'payload', message)
    from pgmq.read('ogentic_automation_fixture', 3, 1);
  `);
  return output ? JSON.parse(output) : null;
}

let installed = false;
try {
  const direct = await fetch(new URL(edgePath, api), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "direct" }),
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(direct.status, 200, "Edge Function fixture is callable through the local gateway");
  assert.deepEqual(await direct.json(), { source: "direct", processed: true });

  sql(`
    begin;
    create extension if not exists pg_cron;
    create extension if not exists pg_net;
    create extension if not exists pgmq;

    create schema ogentic_automation_fixture;
    create table ogentic_automation_fixture.invocations (target text primary key, request_id bigint);

    create function ogentic_automation_fixture.mark_database_invocation() returns void
    language sql
    as $function$
      insert into ogentic_automation_fixture.invocations (target)
      values ('database')
      on conflict do nothing
    $function$;

    create function ogentic_automation_fixture.invoke_edge() returns void
    language sql
    as $function$
      insert into ogentic_automation_fixture.invocations (target, request_id)
      values ('edge', net.http_post(
        url := '${cronUrl}',
        headers := '{"Content-Type":"application/json"}'::jsonb,
        body := '{"source":"cron"}'::jsonb
      ))
      on conflict do nothing
    $function$;

    select pgmq.create('ogentic_automation_fixture');
    select cron.schedule('ogentic-automation-database', '* * * * *',
      'select ogentic_automation_fixture.mark_database_invocation()');
    select cron.schedule('ogentic-automation-edge', '* * * * *',
      'select ogentic_automation_fixture.invoke_edge()');
    commit;
  `);
  installed = true;

  const messageId = sql(`select pgmq.send('ogentic_automation_fixture', '{"documentId":"fixture-1"}'::jsonb)::text;`);
  assert.match(messageId, /^\d+$/);
  const message = readQueue();
  assert.deepEqual(message, { id: messageId, reads: 1, payload: { documentId: "fixture-1" } });
  assert.equal(readQueue(), null, "A read hides the message during its visibility timeout");

  const redelivery = await waitFor(readQueue, 8_000, 250, "The queue did not redeliver the unacknowledged message");
  assert.deepEqual(redelivery, { ...message, reads: 2 });
  assert.equal(sql(`select pgmq.archive('ogentic_automation_fixture', ${messageId});`), "t");
  await delay(3_100);
  assert.equal(readQueue(), null, "The archived message stays out of the delivery queue");

  const invocation = await waitFor(() => {
    const result = JSON.parse(sql(`
      select jsonb_build_object(
        'database', exists (select 1 from ogentic_automation_fixture.invocations where target = 'database'),
        'edge', (
          select jsonb_build_object('status', response.status_code, 'body', response.content)
          from ogentic_automation_fixture.invocations invocation
          join net._http_response response on response.id = invocation.request_id
          where invocation.target = 'edge'
        )
      );
    `));
    return result.database && result.edge ? result.edge : null;
  }, 70_000, 1_000, "Cron did not invoke both targets");

  assert.equal(invocation.status, 200, "Cron reached the Edge Function through pg_net");
  assert.deepEqual(JSON.parse(invocation.body), { source: "cron", processed: true });
  console.log("Verified Edge Function invocation, both Cron targets, and queue visibility, redelivery, and archival.");
} finally {
  if (installed) {
    sql(`
      select cron.unschedule(jobid) from cron.job
      where jobname in ('ogentic-automation-database', 'ogentic-automation-edge');
      select pgmq.drop_queue('ogentic_automation_fixture');
      drop schema ogentic_automation_fixture cascade;
    `);
  }
}
