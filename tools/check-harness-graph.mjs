import { createHash } from "node:crypto";
import { globSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { compileHarnessGraph } from "../contracts/harness/graph.ts";
import { isRepositorySourcePath } from "../contracts/harness/registry.ts";
import { readPublishedHarnessRelease } from "../contracts/harness/release.ts";
import { validateApplicationGraph } from "./application-graph.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const paths = process.argv.slice(2);
const files = paths.length
  ? paths.map((path) => resolve(path))
  : globSync(["apps/*/*/harness-graph.json", "harness/projects/*/graph.json"], { cwd: root })
    .sort().map((path) => resolve(root, path));

if (!files.length) throw new Error("No harness graphs found");

const branch = process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME;
const candidate = /^ogentic\/components\/([a-z0-9-]+)\/([a-f0-9]{40})-([a-f0-9]{64})$/.exec(branch ?? "");
let sawCandidate = false;

function readRegular(path) {
  if (!isRepositorySourcePath(path)) throw new Error(`Invalid repository evidence path: ${path}`);
  const file = resolve(root, path);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile() || realpathSync(file) !== file) {
    throw new Error(`Missing regular repository evidence: ${path}`);
  }
  return readFileSync(file, "utf8");
}

async function verification(file, raw, graph) {
  const location = /^harness\/projects\/([a-z0-9-]+)\/graph\.json$/.exec(relative(root, file));
  if (!location) return compileHarnessGraph(graph);
  const slug = location[1];
  const isCandidate = candidate?.[1] === slug;
  sawCandidate ||= isCandidate;
  const manifestFile = resolve(dirname(file), "manifest.json");
  if (!lstatSync(manifestFile, { throwIfNoEntry: false })) {
    if (isCandidate) throw new Error("Missing candidate export manifest");
    if (lstatSync(resolve(dirname(file), "registration.json"), { throwIfNoEntry: false })) {
      await validateApplicationGraph(slug);
      return Effect.void;
    }
    return compileHarnessGraph(graph);
  }

  const manifest = JSON.parse(readRegular(relative(root, manifestFile)));
  const digest = createHash("sha256").update(raw).digest("hex");
  if (manifest.format !== "ogentic.harness.graph-export.v1" || manifest.projectSlug !== slug ||
      manifest.digest !== digest || manifest.repositoryId !== graph.gitRevision?.repositoryId ||
      manifest.baseSha !== graph.gitRevision?.commitSha || isCandidate &&
      (candidate[2] !== manifest.baseSha || candidate[3] !== digest)) {
    throw new Error("The graph does not match its export manifest or candidate branch");
  }

  const sources = [...(graph.nodes ?? []), ...(graph.componentTypes ?? [])]
    .flatMap((item) => item.sourceFile ? [item.sourceFile] : []);
  const files = new Set();
  for (const { path, lineStart, lineEnd } of sources) {
    const content = readRegular(path);
    if ((lineEnd ?? lineStart ?? 0) > content.split(/\r?\n/).length) throw new Error(`Source line outside ${path}`);
    files.add(path);
  }
  const projections = [...new Set((graph.dataSchemas ?? []).map((item) => item.ontologyProjection?.artifactPath).filter(Boolean))];
  return readPublishedHarnessRelease(raw, manifest.digest, {
    files: [...files],
    ontologyProjections: projections.map((path) => ({ ...JSON.parse(readRegular(path)), path })),
  });
}

for (const path of files) {
  const name = relative(root, path);
  try {
    const raw = readFileSync(path, "utf8");
    const graph = JSON.parse(raw);
    const result = Effect.runSync(Effect.either(await verification(path, raw, graph)));
    if (result._tag === "Left") throw result.left;
    console.log(`${name} · ${graph.nodes.length} nodes and ${graph.relationships?.length ?? 0} relationships validated`);
  } catch (error) {
    console.error(`${name} · ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

if (candidate && !sawCandidate) throw new Error(`No graph export found for candidate project ${candidate[1]}`);
