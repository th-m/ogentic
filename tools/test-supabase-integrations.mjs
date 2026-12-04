import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixtures = join(root, "supabase", "tests", "integrations");
const streams = ["data-api", "automation", "s3", "vectors", "compute"];
const requested = process.argv.slice(2);
const selected = requested.length ? [...new Set(requested)] : streams;
if (selected.some((stream) => !streams.includes(stream))) {
  throw new Error(`Choose from: ${streams.join(", ")}`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = result.stderr?.trim();
    throw new Error(`${command} exited with ${result.signal ?? result.status}${detail ? `\n${detail}` : ""}`);
  }
  return result.stdout;
}

async function port() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port: number } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return number;
}

async function configureStack(configPath, project, useVectors, useAutomation) {
  let config = readFileSync(configPath, "utf8");
  config = config.replace(/^project_id\s*=.*$/m, `project_id = "${project}"`);
  const portLines = [...config.matchAll(/^([a-z_]*port\s*=\s*)[1-9]\d*/gm)];
  const allocated = new Set();
  let sequence = 0;
  for (const _ of portLines) {
    let candidate = await port();
    while (allocated.has(candidate)) candidate = await port();
    allocated.add(candidate);
  }
  const ports = [...allocated];
  config = config.replace(/^([a-z_]*port\s*=\s*)[1-9]\d*/gm, (_, key) => key + ports[sequence++]);
  if (useVectors) {
    config = config.includes("[storage.vector]")
      ? config.replace(/(\[storage\.vector\][^\S\n]*\n(?:[^\n]*\n)*?)^enabled\s*=\s*false/m, "$1enabled = true")
      : `${config}\n[storage.vector]\nenabled = true\n`;
  }
  if (useAutomation) config += "\n[functions.ogentic-automation]\nverify_jwt = false\n";
  writeFileSync(configPath, config);
}

function runFixture(stream, env = process.env) {
  console.log(`\nTesting Supabase ${stream}`);
  try {
    run(process.execPath, [join(fixtures, `${stream}.mjs`)], { env, stdio: "inherit" });
  } catch (error) {
    console.error(`${stream}: ${error.message}`);
    process.exitCode = 1;
  }
}

const supabaseStreams = selected.filter((stream) => stream !== "compute");
if (supabaseStreams.length) {
  const directory = mkdtempSync(join(tmpdir(), "ogentic-supabase-test-"));
  const project = basename(directory).toLowerCase();
  const cli = (args) => run("npm", ["exec", "--yes", "--package=supabase@3.5.0", "--", "supabase", ...args, "--workdir", directory]);
  let attemptedStart = false;
  try {
    const automation = supabaseStreams.includes("automation");
    cli(["init", "--yes", "--agent", "no"]);
    const configPath = join(directory, "supabase", "config.toml");
    await configureStack(configPath, project, supabaseStreams.includes("vectors"), automation);
    if (automation) cpSync(join(fixtures, "functions"), join(directory, "supabase", "functions"), { recursive: true });

    const excluded = ["realtime", "imgproxy", "mailpit", "postgres-meta", "studio", "logflare", "vector", "supavisor"];
    if (!automation) excluded.push("edge-runtime");
    console.log("Starting disposable Supabase services");
    attemptedStart = true;
    cli(["start", "--exclude", excluded.join(",")]);
    const status = JSON.parse(cli(["status", "-o", "json"]));
    const url = new URL(status.API_URL);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Expected a loopback Supabase URL");
    const env = {
      ...process.env,
      OGENTIC_TEST_DB_CONTAINER: `supabase_db_${project}`,
      OGENTIC_TEST_SUPABASE_URL: url.origin,
      OGENTIC_TEST_SUPABASE_INTERNAL_URL: `http://supabase_kong_${project}:8000`,
      OGENTIC_TEST_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
      OGENTIC_TEST_SUPABASE_SECRET_KEY: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY,
      OGENTIC_TEST_STACK_DIR: directory,
      OGENTIC_TEST_DOCKER_NETWORK: `supabase_network_${project}`,
    };
    if (!env.OGENTIC_TEST_SUPABASE_PUBLISHABLE_KEY || !env.OGENTIC_TEST_SUPABASE_SECRET_KEY) {
      throw new Error("Local Supabase status did not provide test API keys");
    }
    for (const stream of supabaseStreams) runFixture(stream, env);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    if (attemptedStart && existsSync(join(directory, "supabase", "config.toml"))) {
      try {
        cli(["stop", "--no-backup"]);
      } catch (error) {
        console.error(`Could not stop disposable project "${project}": ${error.message}`);
        process.exitCode = 1;
      }
    }
    rmSync(directory, { recursive: true, force: true });
  }
}

if (selected.includes("compute")) runFixture("compute");
