import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

const image = "node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f";
const account = "396608773802";
const projectSlug = "ogentic-homepage";
const bundleFormat = "ogentic.amplify.component-bundle.v1";
const commitPattern = /^[0-9a-f]{40}$/;
const stampPath = "compute/default/ogentic-component-release.json";
const releaseDatabaseVariable = "OGENTIC_COMPONENT_GRAPH_RELEASE_DATABASE_URL";
const lostPublisher = "The database publisher session closed before the deployment receipt was recorded.";
const config = [
  "--profile", process.env.OGENTIC_AWS_PROFILE ?? "thom_mango_sandbox",
  "--region", "us-west-2",
  "--no-cli-pager",
];

function capture(command, args) {
  return execFileSync(command, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
}

function run(command, args) {
  execFileSync(command, args, { stdio: "inherit" });
}

function graphRelease(commit) {
  const source = `${commit}:harness/projects/${projectSlug}`;
  const graph = execFileSync("git", ["show", `${source}/graph.json`], { maxBuffer: 16 * 1024 * 1024 });
  const graphDigest = createHash("sha256").update(graph).digest("hex");
  let verifiedExport = false;
  try {
    execFileSync("git", ["cat-file", "-e", `${source}/manifest.json`], { stdio: "ignore" });
    verifiedExport = true;
  } catch (error) {
    if (error.status === null || error.status === undefined) throw error;
  }
  if (verifiedExport) {
    const receipt = JSON.parse(capture("git", ["show", `${source}/manifest.json`]));
    if (receipt.format !== "ogentic.harness.graph-export.v1" || receipt.projectSlug !== projectSlug || receipt.digest !== graphDigest) {
      throw new Error("The selected commit has an invalid component graph export manifest.");
    }
  }
  return { format: bundleFormat, projectSlug, commit, graphDigest, verifiedExport };
}

function bundleDigest(directory, release) {
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() || ![
    "deployment-manifest.json",
    "compute/default/index.js",
    "static/design-system/catalog/index.html",
    stampPath,
  ].every((file) => lstatSync(join(directory, file), { throwIfNoEntry: false })?.isFile())) {
    throw new Error("The Amplify artifact is missing its deployment manifest, server, Storybook catalog, or graph stamp.");
  }
  const stamp = JSON.parse(readFileSync(join(directory, stampPath), "utf8"));
  if (!isDeepStrictEqual(stamp, release)) {
    throw new Error("The Amplify artifact does not belong to the selected Git commit and component graph.");
  }

  const hash = createHash("sha256");
  const root = realpathSync(directory);
  function visit(path) {
    for (const name of readdirSync(path).sort()) {
      const absolute = join(path, name);
      const file = relative(root, absolute).split(sep).join("/");
      const stat = lstatSync(absolute);
      if (stat.isDirectory()) {
        visit(absolute);
      } else if (stat.isSymbolicLink()) {
        const target = readlinkSync(absolute);
        const resolved = relative(root, realpathSync(absolute));
        if (isAbsolute(target) || isAbsolute(resolved) || resolved === ".." || resolved.startsWith(`..${sep}`)) {
          throw new Error(`The Amplify artifact contains an external link at ${file}.`);
        }
        hash.update(`${JSON.stringify([file, "link", target])}\n`);
      } else if (stat.isFile()) {
        const digest = createHash("sha256").update(readFileSync(absolute)).digest("hex");
        hash.update(`${JSON.stringify([file, stat.mode & 0o777, digest])}\n`);
      } else {
        throw new Error(`The Amplify artifact contains an unsupported file at ${file}.`);
      }
    }
  }
  visit(root);
  return hash.digest("hex");
}

function cachedBundle(artifact, release) {
  if (!lstatSync(artifact, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`No cached Amplify artifact for ${release.commit}. Build that checked-out commit first.`);
  }
  const directory = join(artifact, "bundle");
  const receiptPath = join(artifact, "receipt.json");
  if (!lstatSync(receiptPath, { throwIfNoEntry: false })?.isFile()) {
    throw new Error("The cached Amplify artifact has no build receipt.");
  }
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
  const artifactDigest = bundleDigest(directory, release);
  if (!isDeepStrictEqual(receipt, { ...release, artifactDigest })) {
    throw new Error("The cached Amplify artifact differs from its build receipt.");
  }
  return { directory, artifactDigest };
}

function build(release, cache, artifact) {
  if (lstatSync(artifact, { throwIfNoEntry: false })) {
    const bundle = cachedBundle(artifact, release);
    console.log(`Using the existing bundle at ${bundle.directory}`);
    return;
  }

  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(join(cache, "build-"));
  try {
    const archive = join(staging, "source.tar");
    const packageDirectory = join(staging, "package");
    const output = join(packageDirectory, "bundle");
    mkdirSync(output, { recursive: true });
    run("git", ["archive", "--format=tar", "--output", archive, release.commit]);

    const user = process.getuid ? ["--user", `${process.getuid()}:${process.getgid()}`] : [];
    run("docker", [
      "run", "--rm", "--platform", "linux/arm64",
      ...user,
      "--env", "NPM_CONFIG_CACHE=/tmp/ogentic-npm-cache",
      "--env", "XDG_CONFIG_HOME=/tmp/ogentic-config",
      "--env", `OGENTIC_PLATFORM_RELEASE_COMMIT=${release.commit}`,
      "--mount", `type=bind,source=${archive},target=/tmp/ogentic-source.tar,readonly`,
      "--mount", `type=bind,source=${output},target=/bundle`,
      image, "sh", "-eu", "-c", [
        "mkdir /tmp/ogentic",
        "cd /tmp/ogentic",
        "tar -xf /tmp/ogentic-source.tar",
        "npm ci --include=dev --no-audit --no-fund",
        'if test -f .bun-version; then npm exec --yes --package="bun@$(cat .bun-version)" -- npm run amplify:bundle; else npm run amplify:bundle; fi',
        "cp -a apps/ogentic/web/.amplify/. /bundle/",
      ].join(" && "),
    ]);

    const artifactDigest = bundleDigest(output, release);
    writeFileSync(join(packageDirectory, "receipt.json"), `${JSON.stringify({ ...release, artifactDigest }, null, 2)}\n`);
    try {
      renameSync(packageDirectory, artifact);
    } catch (error) {
      // Another build may finish the same revision while this one runs.
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      cachedBundle(artifact, release);
    }
    console.log(`Amplify bundle ready at ${join(artifact, "bundle")}`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function withPublisherSession(environment, publish) {
  const url = process.env[releaseDatabaseVariable];
  if (!url) throw new Error(`Set ${releaseDatabaseVariable} to the release database connection.`);
  let connectionUrl;
  try {
    connectionUrl = new URL(url);
  } catch {
    throw new Error(`Invalid connection URL in ${releaseDatabaseVariable}.`);
  }
  if (connectionUrl.port === "6543" && connectionUrl.hostname.endsWith(".pooler.supabase.com")) {
    throw new Error("The release database connection must use a direct connection or the Supabase session pooler.");
  }

  const { default: postgres } = await import("postgres");
  const lease = new AbortController();
  const db = postgres(url, {
    max: 1, connect_timeout: 10, idle_timeout: 0, max_lifetime: 0, prepare: false,
    onclose: () => lease.abort(),
  });
  const key = `ogentic.amplify.publisher.v1:${projectSlug}:${environment}`;
  let session;
  let backend;
  let heartbeat;
  try {
    try {
      session = await db.reserve();
      const [result] = await session`
        select pg_catalog.pg_try_advisory_lock(pg_catalog.hashtextextended(${key}, 0)) as acquired,
          pg_catalog.pg_backend_pid() as backend
      `;
      if (result.acquired) backend = result.backend;
    } catch {
      throw new Error("Could not acquire a publisher session on the release database.");
    }
    if (backend === undefined) throw new Error(`Another Ogentic publisher is deploying ${projectSlug} to ${environment}.`);

    heartbeat = setInterval(async () => {
      if (lease.signal.aborted) return;
      try {
        const [result] = await session`select pg_catalog.pg_backend_pid() as backend`;
        if (result.backend !== backend) lease.abort();
      } catch {
        lease.abort();
      }
    }, 15_000);
    heartbeat.unref();
    return await publish(session, backend, lease.signal);
  } finally {
    clearInterval(heartbeat);
    if (backend !== undefined && !lease.signal.aborted) {
      try {
        await Promise.race([
          session`
            select pg_catalog.pg_advisory_unlock(pg_catalog.hashtextextended(${key}, 0))
            where pg_catalog.pg_backend_pid() = ${backend}
          `,
          delay(2000, undefined, { ref: false }),
        ]);
      } catch {
        // Closing the session also releases its advisory lock.
      }
    }
    session?.release();
    await db.end({ timeout: 2 });
  }
}

function runAws(aws, args, signal) {
  const env = { ...process.env };
  delete env[releaseDatabaseVariable];
  return new Promise((resolve, reject) => {
    const output = [];
    let outputBytes = 0;
    const child = spawn(aws, args, { stdio: ["inherit", "pipe", "inherit"], env, signal });
    child.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > 16 * 1024 * 1024) child.kill();
      else output.push(chunk);
    });
    child.once("error", (error) => reject(signal.aborted ? new Error(lostPublisher) : error));
    child.once("close", (status) => {
      if (signal.aborted) reject(new Error(lostPublisher));
      else if (status !== 0) reject(new Error("The AWS CLI did not complete successfully."));
      else resolve(Buffer.concat(output).toString("utf8").trim());
    });
  });
}

async function deploymentResult(aws, args, signal) {
  return JSON.parse(await runAws(aws, ["amplifygen3", ...args, "--app", "ogentic", ...config, "--output", "json"], signal));
}

async function deploymentAlias(aws, environment, deploymentId, signal) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const active = await deploymentResult(aws, ["deployment", "get", "--env", environment], signal);
    const alias = active.Aliases?.find((candidate) => candidate.Type === "ENVIRONMENT" && candidate.AliasName === environment);
    const routing = alias?.RoutingConfig;
    if (active.DeploymentId === deploymentId && active.EnvironmentName === environment && active.Status === "SUCCEEDED" &&
      active.Active !== false && Array.isArray(routing) && routing.some((target) => target.DeploymentId === deploymentId && target.Weight === 100) &&
      routing.every((target) => target.DeploymentId === deploymentId || target.Weight === 0)) {
      return alias;
    }
    if (attempt < 4) await delay(2000);
  }
  throw new Error(`Amplify deployment ${deploymentId} succeeded, but it is not serving all traffic in ${environment}. Activation was not recorded.`);
}

async function deploy(environment, release, artifact, action) {
  if (!release.verifiedExport) {
    throw new Error("Deploys require a component graph export from a checked merge. Seed bundles can be built locally.");
  }
  const bundle = cachedBundle(artifact, release);
  const eventId = randomUUID();
  const reporter = ["--no-env-file", "--no-install", "tools/record-component-graph-activation.ts",
    projectSlug, environment, release.commit, eventId, action, bundle.artifactDigest];
  await withPublisherSession(environment, async (session, backend, signal) => {
    let checked;
    try {
      [checked] = await session`
        select component_graph_private.activation_is_eligible(
          ${projectSlug}, ${environment}, ${release.commit}, ${release.graphDigest}, ${action}, ${bundle.artifactDigest}
        ) as eligible
        where pg_catalog.pg_backend_pid() = ${backend}
      `;
    } catch {
      throw new Error("Could not check the component graph release on the publisher session.");
    }
    if (!checked?.eligible) throw new Error("The commit has no matching checked graph release or the artifact is ineligible for this activation.");

    const aws = process.env.OGENTIC_AWS_CLI ?? "aws";
    const selectedAccount = await runAws(aws, [
      "sts", "get-caller-identity", ...config, "--query", "Account", "--output", "text",
    ], signal);
    if (selectedAccount !== account) {
      throw new Error(`The AWS profile resolved to ${selectedAccount}. Ogentic deploys to ${account}.`);
    }

    const deployment = await deploymentResult(aws, ["deploy", "--env", environment, "--prebuilt", bundle.directory], signal);
    const deploymentId = deployment.DeploymentId;
    if (typeof deploymentId !== "string" || !/^[a-zA-Z0-9-]+$/.test(deploymentId) || deployment.Status !== "SUCCEEDED") {
      throw new Error("Amplify did not return a successful deployment receipt.");
    }
    const alias = await deploymentAlias(aws, environment, deploymentId, signal);
    if (alias.Url) console.log(`Active ${environment} URL: ${alias.Url}`);
    console.log(`Amplify deployment ${deploymentId} is active for ${release.commit}.`);

    try {
      if (signal.aborted) throw new Error(lostPublisher);
      const [receipt] = await session`
        select component_graph_private.record_bundle_activation(
          ${projectSlug}, ${environment}, ${release.commit}, ${release.graphDigest}, ${eventId}::uuid, ${action}, ${bundle.artifactDigest}
        ) as recorded
        where pg_catalog.pg_backend_pid() = ${backend}
      `;
      if (!receipt?.recorded) throw new Error("The deployment receipt was declined.");
      console.log(`Recorded ${projectSlug} activation in ${environment} at ${release.commit}.`);
    } catch {
      const retry = ["bun", ...reporter].join(" ");
      throw new Error(`Amplify deployment ${deploymentId} is active, but its graph receipt was not saved. Once you confirm it remains active, retry the receipt without uploading again:\n${retry}`);
    }
  });
}

try {
  const [action, ...args] = process.argv.slice(2);
  const [environment = "preview"] = args;
  const validBuild = action === "build" && args.length === 0;
  const validEnvironment = ["preview", "production"].includes(environment);
  const validDeploy = action === "deploy" && args.length <= 1 && validEnvironment;
  const validRollback = action === "rollback" && args.length === 2 && validEnvironment && commitPattern.test(args[1]);
  if (!validBuild && !validDeploy && !validRollback) {
    throw new Error("Usage: node tools/amplify.mjs build | deploy [preview|production] | rollback <preview|production> <commit-sha>");
  }

  const root = capture("git", ["rev-parse", "--show-toplevel"]);
  process.chdir(root);
  const commit = validRollback ? args[1] : capture("git", ["rev-parse", "HEAD"]);
  const release = graphRelease(commit);
  const cache = join(root, ".amplify", "artifacts", "component-bundle-v1");
  const artifact = join(cache, commit);
  if (validBuild) build(release, cache, artifact);
  else await deploy(environment, release, artifact, validRollback ? "rollback" : "record");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
