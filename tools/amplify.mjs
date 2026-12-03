import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const image = "node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f";
const account = "396608773802";
const config = [
  "--profile", process.env.OGENTIC_AWS_PROFILE ?? "thom_mango_sandbox",
  "--region", "us-west-2",
  "--no-cli-pager",
];

function capture(command, args) {
  return execFileSync(command, args, { encoding: "utf8" }).trim();
}

function run(command, args) {
  execFileSync(command, args, { stdio: "inherit" });
}

function hasBundle(directory) {
  return [
    "deployment-manifest.json",
    "compute/default/index.js",
    "static/design-system/catalog/index.html",
  ].every((file) => existsSync(join(directory, file)));
}

function build(revision, cache, artifact) {
  if (hasBundle(artifact)) {
    console.log(`Using the existing bundle at ${artifact}`);
    return;
  }

  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(join(cache, "build-"));
  try {
    const archive = join(staging, "source.tar");
    const output = join(staging, "bundle");
    mkdirSync(output);
    run("git", ["archive", "--format=tar", "--output", archive, revision]);

    const user = process.getuid ? ["--user", `${process.getuid()}:${process.getgid()}`] : [];
    run("docker", [
      "run", "--rm", "--platform", "linux/arm64",
      ...user,
      "--env", "NPM_CONFIG_CACHE=/tmp/ogentic-npm-cache",
      "--env", "NEXT_TELEMETRY_DISABLED=1",
      "--env", "XDG_CONFIG_HOME=/tmp/ogentic-config",
      "--mount", `type=bind,source=${archive},target=/tmp/ogentic-source.tar,readonly`,
      "--mount", `type=bind,source=${output},target=/bundle`,
      image, "sh", "-eu", "-c", [
        "mkdir /tmp/ogentic",
        "cd /tmp/ogentic",
        "tar -xf /tmp/ogentic-source.tar",
        "npm ci --no-audit --no-fund",
        "npm run amplify:bundle",
        "cp -a apps/ogentic/web/.amplify/. /bundle/",
      ].join(" && "),
    ]);

    if (!hasBundle(output)) throw new Error("The Amplify build did not produce a complete bundle.");
    try {
      renameSync(output, artifact);
    } catch (error) {
      // Another build may finish the same revision while this one runs.
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code) || !hasBundle(artifact)) throw error;
    }
    console.log(`Amplify bundle ready at ${artifact}`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function deploy(environment, artifact) {
  if (!hasBundle(artifact)) {
    throw new Error("Build the checked-out commit with npm run amplify:build first.");
  }

  const aws = process.env.OGENTIC_AWS_CLI ?? "aws";
  const selectedAccount = capture(aws, [
    "sts", "get-caller-identity", ...config, "--query", "Account", "--output", "text",
  ]);
  if (selectedAccount !== account) {
    throw new Error(`The AWS profile resolved to ${selectedAccount}. Ogentic deploys to ${account}.`);
  }

  run(aws, [
    "amplifygen3", "deploy", "--app", "ogentic", "--env", environment,
    "--prebuilt", artifact, ...config,
  ]);
}

try {
  const [action, ...args] = process.argv.slice(2);
  const [environment = "preview"] = args;
  const validBuild = action === "build" && args.length === 0;
  const validDeploy = action === "deploy" && args.length <= 1 && ["preview", "production"].includes(environment);
  if (!validBuild && !validDeploy) {
    throw new Error("Usage: node tools/amplify.mjs build | deploy [preview|production]");
  }

  const root = capture("git", ["rev-parse", "--show-toplevel"]);
  process.chdir(root);
  const revision = capture("git", ["rev-parse", "HEAD"]);
  const cache = join(root, ".amplify", "artifacts");
  const artifact = join(cache, revision);
  if (action === "build") build(revision, cache, artifact);
  else deploy(environment, artifact);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
