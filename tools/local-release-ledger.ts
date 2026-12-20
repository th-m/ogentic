import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { canonical, hash, type CheckedExport, type ReleaseInput } from "./local-graph-export.ts";
import type { GitHubEvidence } from "./local-graph-github.ts";

type Package = { sha256: string; s3VersionId: string };
type Bundle = {
  projectSlug: string;
  environment: string;
  commit: string;
  graphDigest: string;
  migrationDigest: string;
  api: Package;
  workflow: Package;
  phoneAuth: string;
  webDigest?: string;
  origin?: string;
};
type Observation = Bundle & {
  api: Package & { version: string };
  workflow: Package & { version: string };
  bundleDigest: string;
  cloudFormationRelease: string;
  active: boolean;
  deploymentId: string;
  deploymentStatus: string;
  observedAt: string;
};
type Failure = { deploymentId: string; observedAt: string; reason: string };
type Action = "review" | "publish" | "backend-eligible" | "eligible" | "activate" | "fail";
const digest = /^[0-9a-f]{64}$/;
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function objectKeys(value: object, allowed: string[]) {
  assert.deepEqual(Object.keys(value).sort(), [...allowed].sort(), "Unexpected or missing release fields");
}

export function webDigest(root: string) {
  assert(lstatSync(root).isDirectory());
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => {
      const stat = lstatSync(join(root, path));
      assert(stat.isFile() || stat.isDirectory(), "Reject symbolic links in a release");
      return stat.isFile();
    })
    .sort();
  assert(files.includes("index.html") && files.includes("version.json"));
  const result = createHash("sha256");
  for (const path of files) result.update(path + "\0").update(readFileSync(join(root, path)));
  return result.digest("hex");
}

export function verifyBundle(c: ReleaseInput, commit: string, graphDigest: string, backendOnly: boolean) {
  const bytes = readFileSync(c.bundle);
  assert.equal(hash(bytes), c.bundleDigest, "Bundle bytes changed");
  const b: Bundle = JSON.parse(bytes.toString("utf8"));
  objectKeys(b, [
    "projectSlug",
    "environment",
    "commit",
    "graphDigest",
    "migrationDigest",
    "api",
    "workflow",
    "phoneAuth",
    ...(backendOnly ? [] : ["origin", "webDigest"]),
  ]);
  assert(
    b.commit === commit && b.projectSlug === c.slug && b.environment === c.environment && b.graphDigest === graphDigest,
  );
  assert.equal(b.phoneAuth, "paused");
  assert.match(b.migrationDigest, digest);
  for (const [record, path] of [
    [b.api, c.apiZip],
    [b.workflow, c.workflowZip],
  ] as const) {
    objectKeys(record, ["sha256", "s3VersionId"]);
    assert.match(record.s3VersionId, /^[a-zA-Z0-9._+/=-]{1,1024}$/);
    assert.notEqual(record.s3VersionId, "null");
    assert(lstatSync(path).isFile() && lstatSync(path).size > 0);
    assert.equal(hash(readFileSync(path)), record.sha256, "Package bytes changed");
  }
  assert.notEqual(b.api.sha256, b.workflow.sha256);
  if (!backendOnly) {
    assert(b.origin && /^https:\/\/[a-z0-9.-]+$/.test(b.origin) && new URL(b.origin).origin === b.origin);
    assert.equal(webDigest(c.webRoot), b.webDigest, "Static bytes changed");
    const version = JSON.parse(readFileSync(join(c.webRoot, "version.json"), "utf8"));
    assert(
      version.revision === commit &&
        version.environment === c.environment &&
        version.origin === b.origin &&
        version.sms === "paused",
      "Web revision, environment or phone mode does not match production",
    );
  }
  return b;
}

export function verifyObservation(bundle: Bundle, expectedDigest: string, seen: Observation) {
  objectKeys(seen, [
    ...Object.keys(bundle),
    "bundleDigest",
    "deploymentId",
    "deploymentStatus",
    "active",
    "cloudFormationRelease",
    "observedAt",
  ]);
  const {
    bundleDigest,
    deploymentId,
    deploymentStatus,
    active,
    cloudFormationRelease,
    observedAt,
    api,
    workflow,
    ...rest
  } = seen;
  const { version: apiVersion, ...apiPin } = api,
    { version: workflowVersion, ...workflowPin } = workflow;
  assert.match(apiVersion, /^[1-9][0-9]*$/);
  assert.match(workflowVersion, /^[1-9][0-9]*$/);
  assert.match(deploymentId, identifier);
  assert(
    bundle.origin && bundle.webDigest && bundleDigest === expectedDigest && cloudFormationRelease === bundle.commit,
  );
  assert.equal(deploymentStatus, "SUCCEEDED");
  assert.equal(active, true);
  assert.deepEqual(
    { ...rest, api: apiPin, workflow: workflowPin },
    bundle,
    "Deployment readback differs from the eligible bundle",
  );
  assert(Number.isFinite(Date.parse(observedAt)));
}

export function ledger(directory = join(homedir(), ".ogentic", "releases")) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, "graph.sqlite");
  const trusted = (name: string, dir: boolean) => {
    const s = lstatSync(name);
    assert(
      (dir ? s.isDirectory() : s.isFile() && s.nlink === 1) && s.uid === process.getuid!() && !(s.mode & 0o077),
      "Release ledger must be private and operator-owned",
    );
  };
  trusted(directory, true);
  if (lstatSync(path, { throwIfNoEntry: false })) trusted(path, false);
  const prev = process.umask(0o077);
  let db: Database;
  try {
    db = new Database(path, { create: true, strict: true });
  } finally {
    process.umask(prev);
  }
  trusted(path, false);
  db.exec(`
    pragma busy_timeout=5000;
    pragma synchronous=full;
    create table if not exists releases (
      project text not null, ref text not null, action text not null,
      receipt text not null, at text not null, primary key(project,ref,action)
    );
    create trigger if not exists no_update before update on releases begin select raise(abort,'immutable receipt'); end;
    create trigger if not exists no_delete before delete on releases begin select raise(abort,'immutable receipt'); end;
  `);
  const fetch = db.query<{ receipt: string; at: string }, [string, string, string]>(
    "select receipt,at from releases where project=? and ref=? and action=?",
  );
  function prior(project: string, ref: string, action: string) {
    const row = fetch.get(project, ref, action);
    assert(row, "Required local release step missing: " + action);
    return { receipt: JSON.parse(row.receipt), at: row.at };
  }
  const insert = db.query("insert into releases(project,ref,action,receipt,at) values(?,?,?,?,?)");
  function save(project: string, ref: string, action: string, receipt: unknown) {
    const bytes = canonical(receipt);
    const row = fetch.get(project, ref, action);
    if (row) {
      assert(row.receipt === bytes, "An incompatible receipt already exists for " + action);
      return row.at;
    }
    const at = new Date().toISOString();
    insert.run(project, ref, action, bytes, at);
    return at;
  }
  const transaction = db.transaction(
    (
      c: ReleaseInput,
      candidate: CheckedExport,
      evidence: GitHubEvidence,
      action: Action,
      bundle?: Bundle,
      result?: Observation | Failure,
    ) => {
      const project = c.repositoryId + "/" + c.slug,
        pin = candidate.metadata,
        env = project + "/" + c.environment;
      const { headSha, mergeSha } = evidence.graph;
      const identity = {
        owner: evidence.owner,
        ownerId: evidence.ownerId,
        metadata: pin,
        implementationPr: c.implementationPr,
        graphPr: c.graphPr,
        headSha,
      };
      const key = { identity, evidence };
      if (action === "review") {
        assert(!mergeSha);
        return save(project, headSha, "review", key);
      }
      assert(mergeSha);
      assert.deepEqual(prior(project, headSha, "review").receipt.identity, identity, "Candidate changed after review");
      if (action === "publish") {
        for (const t of candidate.types) save(project, t.id + "@" + t.version, "component", t);
        return save(project, mergeSha, "publish", { ...key, artifacts: candidate.filesToWrite });
      }
      assert.deepEqual(prior(project, mergeSha, "publish").receipt.identity, identity, "Release identity changed");
      assert(bundle && bundle.commit === mergeSha && bundle.graphDigest === pin.graphDigest);
      const { origin, webDigest, ...backend } = bundle;
      const backendId = hash(canonical(backend));
      if (action === "backend-eligible") {
        assert(!origin && !webDigest);
        return save(env, backendId, "backend-eligible", { bundle, bundleDigest: c.bundleDigest });
      }
      assert.deepEqual(prior(env, backendId, "backend-eligible").receipt.bundle, backend);
      if (action === "eligible") {
        assert(origin && webDigest);
        return save(env, c.bundleDigest, "eligible", bundle);
      }
      const gate = origin ? prior(env, c.bundleDigest, "eligible") : prior(env, backendId, "backend-eligible");
      if (origin) assert.deepEqual(gate.receipt, bundle);
      assert(result);
      const time = Date.parse(result.observedAt);
      assert(time >= Date.parse(gate.at) && time <= Date.now() + 60_000, "Observation must follow eligibility");
      assert.match(result.deploymentId, identifier);
      if (action === "activate") {
        assert(origin && webDigest && "active" in result);
        verifyObservation(bundle, c.bundleDigest, result);
      } else {
        assert(action === "fail" && "reason" in result);
        objectKeys(result, ["deploymentId", "observedAt", "reason"]);
        assert.match(result.reason, /^[a-zA-Z0-9_. -]{1,160}$/);
      }
      return save(env, result.deploymentId, "outcome", {
        action,
        commit: mergeSha,
        graphDigest: pin.graphDigest,
        bundleDigest: c.bundleDigest,
        result,
      });
    },
  );
  return {
    path,
    record: transaction.immediate,
    history(c: ReleaseInput) {
      const project = c.repositoryId + "/" + c.slug;
      const rows = db
        .query<{ action: string; at: string; receipt: string }, [string, string]>(
          "select action,at,receipt from releases where project in (?,?) and action <> 'component' order by rowid",
        )
        .all(project, project + "/" + c.environment);
      return rows.map((r) => {
        const { artifacts, ...fields } = JSON.parse(r.receipt);
        return { action: r.action, at: r.at, ...fields };
      });
    },
    close: () => db.close(),
  };
}
