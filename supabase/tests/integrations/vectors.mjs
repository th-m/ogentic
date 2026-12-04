import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const dbContainer = process.env.OGENTIC_TEST_DB_CONTAINER;
const apiUrl = process.env.OGENTIC_TEST_SUPABASE_URL;
const secretKey = process.env.OGENTIC_TEST_SUPABASE_SECRET_KEY;
assert.ok(dbContainer && apiUrl && secretKey, "Run this test with the disposable Supabase integration harness");

const endpoint = new URL("/storage/v1/vector/", apiUrl);
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname), "Vector fixtures require a loopback Supabase API");

execFileSync("docker", ["exec", "-i", dbContainer, "psql", "-X", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], {
  input: `
    begin;
    create extension if not exists vector with schema extensions;
    create schema ogentic_vector_fixture;
    set local search_path = ogentic_vector_fixture, extensions, public;

    create table documents (
      id text primary key,
      embedding vector(3) not null
    );

    insert into documents values
      ('near', '[1,0,0]'),
      ('adjacent', '[0.8,0.6,0]'),
      ('far', '[0,1,0]');

    create index on documents using hnsw (embedding vector_cosine_ops);

    do $fixture$
    declare
      nearest text[];
    begin
      select array(select id from documents order by embedding <=> '[1,0,0]'::vector limit 2)
        into nearest;
      if nearest is distinct from array['near', 'adjacent'] then
        raise exception 'Unexpected nearest neighbors: %', nearest;
      end if;

      begin
        insert into documents values ('wrong-dimension', '[1,0]');
        raise exception 'pgvector accepted a vector with the wrong dimension';
      exception when data_exception then
        null;
      end;
    end;
    $fixture$;
    rollback;
  `,
  stdio: ["pipe", "inherit", "inherit"],
});

const vectorBucketName = `ogentic-vector-test-${randomUUID().slice(0, 8)}`;
const indexName = "document-search";
const bucket = { vectorBucketName };
const index = { ...bucket, indexName };

async function request(action, body) {
  return fetch(new URL(action, endpoint), {
    method: "POST",
    headers: {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
}

async function expectSuccess(action, body) {
  const response = await request(action, body);
  assert.ok(response.ok, `${action} returned HTTP ${response.status}`);
  return response;
}

await expectSuccess("CreateVectorBucket", bucket);
try {
  await expectSuccess("CreateIndex", { ...index, dataType: "float32", dimension: 3, distanceMetric: "cosine" });
  try {
    await expectSuccess("PutVectors", {
      ...index,
      vectors: [
        { key: "near", data: { float32: [1, 0, 0] } },
        { key: "adjacent", data: { float32: [0.8, 0.6, 0] } },
        { key: "far", data: { float32: [0, 1, 0] } },
      ],
    });
    const matches = await (await expectSuccess("QueryVectors", {
      ...index,
      queryVector: { float32: [1, 0, 0] },
      topK: 2,
    })).json();
    assert.deepEqual(matches.vectors.map(({ key }) => key), ["near", "adjacent"]);

    const wrongDimension = await request("PutVectors", {
      ...index,
      vectors: [{ key: "wrong-dimension", data: { float32: [1, 0] } }],
    });
    assert.ok(!wrongDimension.ok, "Vector Bucket accepted a vector with the wrong dimension");
  } finally {
    await expectSuccess("DeleteIndex", index);
  }
} finally {
  await expectSuccess("DeleteVectorBucket", bucket);
}

console.log("pgvector and Vector Buckets returned the expected nearest neighbors and rejected wrong dimensions");
