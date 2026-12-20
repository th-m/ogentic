// Owner-operated release path. All GitHub calls read metadata. No hosted release is inferred.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Data, Effect } from "effect";
import { checkedExport, git, materialize, type ReleaseInput } from "./local-graph-export.ts";
import { inspectGitHub } from "./local-graph-github.ts";
import { ledger, verifyBundle } from "./local-release-ledger.ts";

class ReleaseError extends Data.TaggedError("ReleaseError")<{ message: string }> {}
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const commands = [
  "prepare",
  "replay",
  "review",
  "publish",
  "backend-eligible",
  "eligible",
  "activate",
  "fail",
  "status",
] as const;
type Command = (typeof commands)[number];

function run() {
  const [name, path, ...extra] = process.argv.slice(2);
  const cmd = commands.find((c) => c === name);
  assert(
    cmd && path && !extra.length,
    "Usage: bun tools/local-graph-release.ts " + commands.join("|") + " CONFIG.json",
  );
  const c: ReleaseInput = json(path);
  const scope = { publisher: "local-owner", hostedPublication: false };
  if (cmd === "status") {
    const db = ledger();
    try {
      return { ...scope, path: db.path, history: db.history(c) };
    } finally {
      db.close();
    }
  }
  const candidate = checkedExport(c);
  if (cmd === "prepare") {
    assert.equal(git(c, "status", "--porcelain"), "", "Gambit checkout must be clean");
    assert.equal(git(c, "rev-parse", "HEAD").trim(), c.baseSha);
  }
  materialize(c, candidate, cmd === "prepare");
  if (cmd === "prepare" || cmd === "replay") return { ...scope, action: cmd, candidate: candidate.metadata };
  const evidence = inspectGitHub(c, candidate, cmd !== "review");
  const needsBundle = (action: Command) => action !== "review" && action !== "publish";
  const bundle = needsBundle(cmd)
    ? verifyBundle(
        c,
        evidence.graph.mergeSha!,
        candidate.metadata.graphDigest,
        cmd === "backend-eligible" || (cmd === "fail" && !json(c.bundle).webDigest),
      )
    : undefined;
  const result = cmd === "activate" ? json(c.observation) : cmd === "fail" ? json(c.failure) : undefined;
  const db = ledger();
  try {
    const recordedAt = db.record(c, candidate, evidence, cmd, bundle, result);
    return {
      ...scope,
      action: cmd,
      recordedAt,
      path: db.path,
      candidate: candidate.metadata,
      evidence,
      ...(bundle && { bundleDigest: c.bundleDigest }),
      ...(result && { deploymentId: result.deploymentId }),
    };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const outcome = Effect.runSync(
    Effect.either(
      Effect.try({
        try: run,
        catch: (cause) =>
          new ReleaseError({ message: cause instanceof Error ? cause.message.slice(0, 500) : "Local release failed" }),
      }),
    ),
  );
  if (outcome._tag === "Left") {
    console.error(outcome.left.message);
    process.exitCode = 1;
  } else console.log(JSON.stringify(outcome.right, null, 2));
}
