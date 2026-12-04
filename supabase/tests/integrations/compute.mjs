import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const image = "apache/age:release_PG16_1.6.0@sha256:16aa423d20a31aed36a3313244bf7aa00731325862f20ed584510e381f2feaed";
const container = `ogentic-age-test-${randomUUID()}`;

async function waitForPostgres() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const result = spawnSync("docker", [
      "exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "postgres",
    ], { stdio: "ignore", timeout: 5_000 });
    if (result.status === 0) return;
    await delay(500);
  }
  throw new Error("The isolated AGE Postgres container did not become ready");
}

try {
  execFileSync("docker", [
    "run", "--detach", "--rm", "--name", container, "--network", "none", "-e", "POSTGRES_PASSWORD", image,
  ], {
    env: { ...process.env, POSTGRES_PASSWORD: randomBytes(24).toString("hex") },
    stdio: ["ignore", "ignore", "inherit"],
    timeout: 180_000,
  });
  await waitForPostgres();

  const results = execFileSync("docker", [
    "exec", "-i", container, "psql", "-XAtq", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1",
  ], {
    encoding: "utf8",
    timeout: 15_000,
    input: `
      CREATE EXTENSION IF NOT EXISTS age;
      LOAD 'age';
      SET search_path = ag_catalog, public;
      SELECT create_graph('ogentic_app_data');
      SELECT * FROM cypher('ogentic_app_data', $$
        CREATE (:Product {name: 'Widget'})-[:USES]->(:Part {name: 'Fastener'})
      $$) AS (result agtype);
      SELECT result::text FROM cypher('ogentic_app_data', $$
        MATCH (:Product {name: 'Widget'})-[:USES]->(part:Part)
        RETURN part.name
      $$) AS (result agtype);
    `,
  });
  assert.equal(results.trim(), "Fastener");
  console.log("Apache AGE fixture traversed an app data graph on isolated Postgres");
} finally {
  spawnSync("docker", ["rm", "--force", container], { stdio: "ignore", timeout: 15_000 });
}
