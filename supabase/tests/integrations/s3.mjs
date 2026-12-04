import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const database = process.env.OGENTIC_TEST_DB_CONTAINER;
const network = process.env.OGENTIC_TEST_DOCKER_NETWORK;
assert.ok(database && network, "Run the Supabase integration test harness to supply the disposable database and Docker network");

const emulator = `ogentic-s3-${randomUUID().slice(0, 8)}`;
const emulatorImage = "localstack/localstack:4.6.0";
const csv = "id,title\n1,Quick start\n2,API guide\n";
const region = "us-east-1";
const bucket = "ogentic-fixture";
const objectKey = "documents.csv";

function docker(args, input) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    input,
    timeout: 180_000,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

docker([
  "run", "--detach", "--rm", "--name", emulator, "--network", network,
  "--env", "SERVICES=s3", "--env", "EAGER_SERVICE_LOADING=1",
  "--env", "AWS_ACCESS_KEY_ID=test", "--env", "AWS_SECRET_ACCESS_KEY=test",
  "--env", `AWS_DEFAULT_REGION=${region}`, emulatorImage,
]);

try {
  docker(["exec", "-i", emulator, "sh", "-eu", "-c", `
    for attempt in $(seq 1 30); do
      if awslocal s3api list-buckets --cli-connect-timeout 1 --cli-read-timeout 1 >/dev/null 2>&1; then
        awslocal s3api create-bucket --bucket "$1" >/dev/null
        cat > /tmp/ogentic-fixture.csv
        awslocal s3api put-object --bucket "$1" --key "$2" --body /tmp/ogentic-fixture.csv >/dev/null
        exit 0
      fi
      sleep 1
    done
    printf '%s\\n' 'LocalStack S3 failed its readiness check' >&2
    exit 1
  `, "seed-s3", bucket, objectKey], csv);

  const output = docker([
    "exec", "-i", database, "psql", "-XAtq", "-U", "postgres", "-d", "postgres",
    "-v", "ON_ERROR_STOP=1",
  ], String.raw`
    begin;
    create schema if not exists extensions;
    create schema if not exists vault;
    create extension if not exists wrappers with schema extensions;
    create extension if not exists supabase_vault with schema vault;
    create schema ogentic_s3_fixture;

    select n.nspname as wrapper_schema
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'wrappers' \gset

    select vault.create_secret('test', 'ogentic_s3_fixture_access_key') as fixture_access_key \gset
    select vault.create_secret('test', 'ogentic_s3_fixture_secret_key') as fixture_secret_key \gset

    create foreign data wrapper ogentic_s3_fixture_wrapper
      handler :"wrapper_schema".s3_fdw_handler
      validator :"wrapper_schema".s3_fdw_validator;

    create server ogentic_s3_fixture_server
      foreign data wrapper ogentic_s3_fixture_wrapper
      options (
        vault_access_key_id :'fixture_access_key',
        vault_secret_access_key :'fixture_secret_key',
        aws_region '${region}',
        endpoint_url 'http://${emulator}:4566',
        path_style_url 'true'
      );

    create foreign table ogentic_s3_fixture.documents (id text, title text)
      server ogentic_s3_fixture_server
      options (uri 's3://${bucket}/${objectKey}', format 'csv', has_header 'true');

    select json_build_object(
      'rows', (select json_agg(json_build_array(id, title) order by id) from ogentic_s3_fixture.documents),
      'anonSchemaAccess', has_schema_privilege('anon', 'ogentic_s3_fixture', 'USAGE')
    );
    rollback;
  `);

  assert.deepEqual(JSON.parse(output), {
    rows: [["1", "Quick start"], ["2", "API guide"]],
    anonSchemaAccess: false,
  });
  console.log("S3 Wrapper read the expected CSV rows using Vault credentials in a private schema");
} finally {
  const stopped = spawnSync("docker", ["stop", "--time", "1", emulator], { encoding: "utf8" });
  if (stopped.error) throw stopped.error;
  if (stopped.status !== 0 && !stopped.stderr.includes("No such container")) {
    throw new Error(`Could not stop the disposable S3 emulator: ${stopped.stderr.trim()}`);
  }
}
