import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "bun:test";
import { checkedExport, hash, materialize, verifyExportCommit, type ReleaseInput } from "../local-graph-export.ts";
import { actionReceipt, type GitHubEvidence } from "../local-graph-github.ts";
import { ledger, verifyBundle, webDigest } from "../local-release-ledger.ts";

test("only the latest passing GitHub Actions check on the exact head qualifies", () => {
  const sha = "a".repeat(40);
  const ok = {
    id: 1,
    head_sha: sha,
    name: "ontology-contracts",
    app: { id: 17, slug: "github-actions" },
    status: "completed",
    conclusion: "success",
    html_url: "https://example.invalid/ci",
  };
  const verify = (...checks: (typeof ok)[]) =>
    actionReceipt({ check_runs: checks, total_count: checks.length }, sha, ok.name, 17);
  assert.equal(verify(ok).sha, sha);
  assert.throws(() => verify({ ...ok, head_sha: "b".repeat(40) }));
  assert.throws(() => verify({ ...ok, app: { ...ok.app, id: 18 } }));
  assert.throws(() => verify(ok, { ...ok, id: 2, conclusion: "failure" }));
  assert.throws(() => verify(ok, { ...ok, id: 3, status: "queued" }));
  assert.throws(() => actionReceipt({ total_count: 2, check_runs: [ok] }, sha, ok.name, 17));
});

function fixture(home: string) {
  const checkout = join(home, "game"),
    proposal = join(home, "proposal.json"),
    output = join(home, "out"),
    webRoot = join(home, "web");
  mkdirSync(checkout);
  mkdirSync(webRoot);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.email=test@example.invalid", "-c", "user.name=Fixture", "-c", "commit.gpgsign=false", ...args],
      { cwd: checkout, encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } },
    ).trim();
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/demo/game.git");
  const commit = () => {
    git("add", ".");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  writeFileSync(join(checkout, "index.ts"), "export const game=true;");
  const baseSha = commit();
  const sourceFile = { path: "index.ts" };
  const dependency = { id: "table", version: "1.0.0" };
  const graph = {
    gitRevision: { repositoryId: "111", commitSha: baseSha },
    nodes: [
      {
        id: "game",
        name: "Game",
        project: { objective: "Release the game", acceptanceCriteria: ["Enable production sign-in"] },
      },
      { id: "production", name: "Production", environment: { stage: "STAGE_PRODUCTION" } },
      { id: "match", name: "Match", application: { purpose: "Play a game" } },
      { id: "web", name: "Web", frontend: { framework: "React" }, sourceFile, componentType: dependency },
    ],
    relationships: [
      { id: "game-prod", sourceId: "game", targetId: "production", contains: {} },
      { id: "game-match", sourceId: "game", targetId: "match", contains: {} },
      { id: "match-web", sourceId: "match", targetId: "web", contains: {} },
      { id: "match-prod", sourceId: "match", targetId: "production", deploysTo: {} },
    ],
    componentTypes: [
      { ...dependency, name: "Table", layer: "COMPONENT_LAYER_FRONTEND", sourceFile, contractDeclared: true },
    ],
  };
  writeFileSync(proposal, JSON.stringify(graph));
  const c: ReleaseInput = {
    slug: "game",
    repository: "demo/game",
    repositoryId: "111",
    checkout,
    baseSha,
    proposal,
    output,
    webRoot,
    proposalDigest: hash(readFileSync(proposal)),
    implementationPr: 1,
    graphPr: 2,
    environment: "production",
    apiZip: join(home, "api.zip"),
    workflowZip: join(home, "workflow.zip"),
    bundle: join(home, "bundle.json"),
    bundleDigest: "",
    observation: join(home, "seen.json"),
    failure: join(home, "failed.json"),
  };
  const candidate = checkedExport(c);
  materialize(c, candidate, true);
  cpSync(join(output, "harness"), join(checkout, "harness"), { recursive: true });
  const head = commit(),
    tree = verifyExportCommit(c, candidate, head);
  return { c, candidate, commit, head, tree };
}

test("reviewed input, Git bytes and two-file export must agree", () => {
  const home = mkdtempSync(join(tmpdir(), "ogentic-local-release-"));
  try {
    const { c, candidate, commit } = fixture(home);
    assert.deepEqual(checkedExport(c), candidate);
    assert.throws(() => checkedExport({ ...c, proposalDigest: "a".repeat(64) }));
    const file = join(c.checkout, candidate.root, "graph.json");
    writeFileSync(file, readFileSync(file, "utf8") + " ");
    assert.throws(() => verifyExportCommit(c, candidate, commit()), /Unexpected export bytes/);
    writeFileSync(join(c.checkout, "index.ts"), "export const game=false;");
    assert.throws(() => verifyExportCommit(c, candidate, commit()), /only changes/);
    writeFileSync(join(c.output, candidate.root, "manifest.json"), "{}");
    assert.throws(() => materialize(c, candidate, false), /differs/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("local publication, backend eligibility, full bundle and actual deployment are distinct receipts", () => {
  const home = mkdtempSync(join(tmpdir(), "ogentic-local-release-"));
  const path = join(home, "private");
  const db = ledger(path);
  try {
    const { c, candidate, head, tree } = fixture(home);
    const commit = "d".repeat(40);
    const graph = {
      number: 2,
      url: "https://github.com/demo/game/pull/2",
      branch: candidate.metadata.branch,
      baseSha: c.baseSha,
      headSha: head,
      headTree: tree,
      headChecks: [],
      mergeSha: null,
      mergeChecks: [],
    };
    const review: GitHubEvidence = {
      owner: "demo",
      ownerId: 12,
      graph,
      implementation: { ...graph, number: 1, mergeSha: c.baseSha },
    };
    const merged = { ...review, graph: { ...graph, mergeSha: commit } };
    assert.throws(() => db.record(c, candidate, merged, "publish"), /missing: review/);
    db.record(c, candidate, review, "review");
    assert.throws(() => db.record(c, candidate, { ...merged, ownerId: 13 }, "publish"), /changed after review/);
    const at = db.record(c, candidate, merged, "publish");
    assert.equal(db.record(c, candidate, merged, "publish"), at);
    const backend = {
      projectSlug: c.slug,
      environment: c.environment,
      commit,
      graphDigest: candidate.metadata.graphDigest,
      phoneAuth: "paused",
      migrationDigest: hash("sql"),
      api: { sha256: hash("api"), s3VersionId: "api-1" },
      workflow: { sha256: hash("workflow"), s3VersionId: "workflow-1" },
    };
    writeFileSync(c.apiZip, "api");
    writeFileSync(c.workflowZip, "workflow");
    function pin(bundle: unknown, only: boolean) {
      writeFileSync(c.bundle, JSON.stringify(bundle));
      c.bundleDigest = hash(readFileSync(c.bundle));
      return verifyBundle(c, commit, backend.graphDigest, only);
    }
    const verified = pin(backend, true);
    assert.throws(() => pin({ ...backend, phoneAuth: "enabled" }, true));
    assert.throws(() => pin({ ...backend, commit: c.baseSha }, true));
    const origin = "https://game.example.invalid";
    writeFileSync(join(c.webRoot, "index.html"), "Hello");
    writeFileSync(
      join(c.webRoot, "version.json"),
      JSON.stringify({ revision: commit, environment: c.environment, origin, sms: "paused" }),
    );
    const full = { ...backend, origin, webDigest: webDigest(c.webRoot) };
    const bundle = pin(full, false);
    assert.throws(() => db.record(c, candidate, merged, "eligible", bundle), /missing: backend-eligible/);
    pin(backend, true);
    db.record(c, candidate, merged, "backend-eligible", verified);
    pin(full, false);
    assert.throws(() => db.record(c, candidate, merged, "activate", bundle), /missing: eligible/);
    db.record(c, candidate, merged, "eligible", bundle);
    const observation = {
      ...full,
      bundleDigest: c.bundleDigest,
      active: true,
      observedAt: new Date().toISOString(),
      api: { ...full.api, version: "7" },
      workflow: { ...full.workflow, version: "9" },
      cloudFormationRelease: commit,
      deploymentId: "actual-release",
      deploymentStatus: "SUCCEEDED",
    };
    for (const invalid of [
      { origin: "https://other.example.invalid" },
      { active: false },
      { webDigest: hash("wrong") },
      { deploymentStatus: "PENDING" },
      { api: { ...observation.api, version: "$LATEST" } },
      { cloudFormationRelease: c.baseSha },
    ]) {
      assert.throws(() => db.record(c, candidate, merged, "activate", bundle, { ...observation, ...invalid }));
    }
    db.record(c, candidate, merged, "fail", bundle, {
      deploymentId: "failed",
      observedAt: observation.observedAt,
      reason: "bad readback",
    });
    assert.throws(() =>
      db.record(c, candidate, merged, "activate", bundle, { ...observation, deploymentId: "failed" }),
    );
    db.record(c, candidate, merged, "activate", bundle, observation);
    db.record(c, candidate, merged, "activate", bundle, observation);
    writeFileSync(join(c.webRoot, "index.html"), "drift");
    assert.throws(() => verifyBundle(c, commit, backend.graphDigest, false), /Static bytes changed/);
    const other = ledger(path);
    try {
      assert.deepEqual(
        other.history(c).map((r) => r.action),
        ["review", "publish", "backend-eligible", "eligible", "fail", "activate"],
      );
    } finally {
      other.close();
    }
  } finally {
    db.close();
    rmSync(home, { recursive: true, force: true });
  }
});
