import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Effect } from "effect";
import { verifyPublishedHarnessGraph } from "../contracts/harness/graph.ts";
import { isRepositorySourcePath } from "../contracts/harness/registry.ts";
import { readPublishedHarnessRelease } from "../contracts/harness/release.ts";

export type ReleaseInput = {
  slug: string;
  repository: string;
  repositoryId: string;
  checkout: string;
  baseSha: string;
  proposal: string;
  proposalDigest: string;
  output: string;
  implementationPr: number;
  graphPr: number;
  environment: string;
  bundle: string;
  bundleDigest: string;
  webRoot: string;
  apiZip: string;
  workflowZip: string;
  observation: string;
  failure: string;
};

export const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, sorted(v)]),
  );
}

export function canonical(value: unknown): string {
  return JSON.stringify(sorted(value), null, 2) + "\n";
}

export function git(c: ReleaseInput, ...args: string[]) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    cwd: c.checkout,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

const key = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function validateInput(c: ReleaseInput) {
  assert.match(c.slug, key);
  assert.match(c.environment, key);
  assert.match(c.repositoryId, /^[1-9]\d+$/);
  assert.match(c.repository, /^[a-zA-Z0-9][a-zA-Z0-9-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
  assert.match(c.baseSha, /^[0-9a-f]{40}$/);
  assert.match(c.proposalDigest, /^[0-9a-f]{64}$/);
  for (const path of [c.checkout, c.proposal, c.output]) assert(isAbsolute(path), "Use absolute paths");
  const remote = git(c, "remote", "get-url", "origin").trim();
  assert(
    [buildHttps(c), buildHttps(c) + ".git", "git@github.com:" + c.repository + ".git"].includes(remote),
    "Origin must match the linked GitHub repository",
  );
  assert.equal(git(c, "rev-parse", "--verify", c.baseSha + "^{commit}").trim(), c.baseSha);
}

function buildHttps(c: ReleaseInput) {
  return "https://github.com/" + c.repository;
}

function fileAt(c: ReleaseInput, commit: string, path: string, executable = true) {
  assert(
    isRepositorySourcePath(path) && path.length <= 400 && path.split("/").every((f) => /^[a-zA-Z0-9._$-]+$/.test(f)),
  );
  const entry = git(c, "ls-tree", commit, "--", path)
    .trim()
    .match(/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/);
  assert(entry && entry[3] === path && (executable || entry[1] === "100644"), "Missing or unsafe file " + path);
  return { path, blobSha: entry[2] };
}

// Reproduce ontology/worker/src/component_graph.rs::checked_export for graphs without ontology projections.
// The local publisher rejects planned paths, partial verification and unsupported evidence.
export function checkedExport(c: ReleaseInput) {
  validateInput(c);
  const raw = readFileSync(c.proposal);
  assert(raw.length <= 1048576 && hash(raw) === c.proposalDigest, "Reviewed proposal bytes changed");
  const input = JSON.parse(raw.toString("utf8"));
  assert(input.gitRevision?.repositoryId === c.repositoryId, "Proposal repository mismatch");
  input.gitRevision = { repositoryId: c.repositoryId, commitSha: c.baseSha };
  delete input.git_revision;
  delete input.revisionId;
  delete input.revision_id;
  const files = new Set<string>();
  for (const n of [...input.nodes, ...(input.componentTypes ?? [])]) {
    if (!n.sourceFile) continue;
    const { path, lineStart, lineEnd } = n.sourceFile;
    assert(!lineStart && !lineEnd, "The local publisher does not support line anchors");
    files.add(path);
  }
  assert(files.size > 0 && files.size <= 256);
  const paths = [...files].sort();
  const evidence = { files: paths, plannedSourceFiles: [], ontologyProjections: [] };
  const sourceFiles = paths.map((path) => fileAt(c, c.baseSha, path));
  const verified = Effect.runSync(verifyPublishedHarnessGraph(input, evidence));
  assert.deepEqual(verified.diagnostics, []);
  const graph = verified.toExportJson();
  assert(graph && typeof graph === "object" && !Array.isArray(graph));
  const normalized = JSON.parse(canonical(graph));
  assert(normalized.nodes.some((n: { id: string; project?: unknown }) => n.id === c.slug && n.project));
  assert(
    normalized.nodes.some(
      (n: { id: string; environment?: { stage: string } }) =>
        n.id === c.environment && n.environment?.stage === "STAGE_PRODUCTION",
    ),
    "Target must be a declared production environment",
  );
  assert(
    normalized.relationships.some(
      (r: { targetId: string; deploysTo?: unknown }) => r.targetId === c.environment && r.deploysTo,
    ),
    "No application targets production",
  );
  assert(!normalized.dataSchemas?.some((s: { ontologyProjection?: unknown }) => s.ontologyProjection));
  const normalizedFiles = new Set<string>();
  for (const n of [...normalized.nodes, ...(normalized.componentTypes ?? [])]) {
    if (n.sourceFile) normalizedFiles.add(n.sourceFile.path);
  }
  assert.deepEqual([...normalizedFiles].sort(), paths, "Noncanonical source declarations");
  const graphJson = canonical(graph);
  const digest = hash(graphJson);
  const reader = Effect.runSync(readPublishedHarnessRelease(graphJson, digest, evidence));
  assert.deepEqual(reader.diagnostics, []);
  const replay = Effect.runSync(verifyPublishedHarnessGraph(graph, evidence));
  assert.equal(canonical(replay.toExportJson()), graphJson, "Normalized graph cannot be replayed");
  const manifest = {
    format: "ogentic.harness.graph-export.v1",
    projectSlug: c.slug,
    repositoryId: c.repositoryId,
    baseSha: c.baseSha,
    digest,
    sourceFiles,
    plannedSourceFiles: [],
    ontologyInputs: [],
  };
  const manifestJson = canonical(manifest);
  assert([graphJson, manifestJson].every((raw) => Buffer.byteLength(raw) <= 1048576));
  const root = "harness/projects/" + c.slug;
  const filesToWrite = { [root + "/graph.json"]: graphJson, [root + "/manifest.json"]: manifestJson };
  const metadata = {
    projectSlug: c.slug,
    repository: c.repository,
    repositoryId: c.repositoryId,
    baseSha: c.baseSha,
    sourceTree: git(c, "rev-parse", c.baseSha + "^{tree}").trim(),
    proposalDigest: c.proposalDigest,
    graphDigest: digest,
    manifestDigest: hash(manifestJson),
    branch: "ogentic/components/" + c.slug + "/" + c.baseSha + "-" + digest,
    componentVersions: Object.fromEntries(
      (normalized.componentTypes ?? []).map((t: { id: string; version: string }) => [t.id, t.version]),
    ),
    declaredSources: paths.length,
    environment: c.environment,
  };
  return { root, metadata, filesToWrite, sourceFiles, types: normalized.componentTypes ?? [] };
}

export type CheckedExport = ReturnType<typeof checkedExport>;

export function verifyExportCommit(c: ReleaseInput, candidate: CheckedExport, ref: string) {
  assert.match(ref, /^[0-9a-f]{40}$/);
  const changes = git(c, "diff", "--no-renames", "--name-only", c.baseSha, ref).trim().split("\n");
  assert.deepEqual(changes, Object.keys(candidate.filesToWrite), "The two managed files must be the only changes");
  for (const [path, expected] of Object.entries(candidate.filesToWrite)) {
    fileAt(c, ref, path, false);
    assert(git(c, "show", ref + ":" + path) === expected, "Unexpected export bytes at " + path);
  }
  assert.deepEqual(
    candidate.sourceFiles.map((f) => fileAt(c, ref, f.path)),
    candidate.sourceFiles,
  );
  return git(c, "rev-parse", ref + "^{tree}").trim();
}

export function materialize(c: ReleaseInput, candidate: CheckedExport, create: boolean) {
  const output = { ...candidate.filesToWrite, "candidate.json": canonical(candidate.metadata) };
  if (create && !existsSync(c.output)) {
    mkdirSync(c.output, { mode: 0o700 });
    mkdirSync(join(c.output, candidate.root), { recursive: true });
    for (const [path, raw] of Object.entries(output)) writeFileSync(join(c.output, path), raw, { flag: "wx" });
  }
  for (const [path, raw] of Object.entries(output)) {
    const file = join(c.output, path);
    const stat = lstatSync(file);
    assert(
      stat.isFile() && !(stat.mode & 0o111) && readFileSync(file, "utf8") === raw,
      "Reviewed candidate differs at " + path,
    );
  }
}
