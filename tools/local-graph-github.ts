import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { git, verifyExportCommit, type CheckedExport, type ReleaseInput } from "./local-graph-export.ts";

type Check = {
  id: number;
  head_sha: string;
  name: string;
  status: string;
  conclusion: string | null;
  app: { id: number; slug: string };
  html_url: string;
};

export function actionReceipt(
  data: { total_count: number; check_runs: Check[] },
  ref: string,
  name: string,
  appId: number,
) {
  assert.equal(data.total_count, data.check_runs.length, "Truncated check evidence");
  const run = data.check_runs
    .filter((r) => r.name === name && r.head_sha === ref && r.app?.slug === "github-actions" && r.app.id === appId)
    .sort((a, b) => b.id - a.id)[0];
  assert(
    run?.status === "completed" && run.conclusion === "success",
    name + " needs a passing GitHub Actions check at " + ref,
  );
  return { name, id: run.id, sha: ref, appId, url: run.html_url, conclusion: run.conclusion };
}

function read(path: string) {
  return JSON.parse(
    execFileSync("gh", ["api", "--hostname", "github.com", path], {
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
}

// GitHub is read-only here. Only the account that owns this repository may publish.
export function inspectGitHub(c: ReleaseInput, candidate: CheckedExport, merged: boolean) {
  const api = (path: string) => read("repos/" + c.repository + path);
  const user = read("user");
  const repo = api("");
  assert(repo.full_name === c.repository && String(repo.id) === c.repositoryId && !repo.archived);
  assert(
    repo.default_branch === "main" &&
      repo.owner.type === "User" &&
      repo.owner.id === user.id &&
      user.login === repo.owner.login &&
      repo.permissions?.admin,
    "Sign in to GitHub as the repository owner",
  );
  const main = api("/branches/main");
  const required: { app_id: number; context: string }[] = main.protection?.required_status_checks?.checks ?? [];
  const actions = read("apps/github-actions");
  assert(
    main.protected &&
      actions.slug === "github-actions" &&
      Number.isSafeInteger(actions.id) &&
      required.some((item) => item.context === "ontology-contracts" && item.app_id === actions.id),
    "Protect main and require ontology-contracts from GitHub Actions",
  );
  const names = [
    ...new Set(["ontology-contracts", ...required.filter((r) => r.app_id === actions.id).map((r) => r.context)]),
  ];
  function checks(sha: string) {
    const data = api("/commits/" + sha + "/check-runs?per_page=100");
    return names.map((name) => actionReceipt(data, sha, name, actions.id));
  }
  function pull(number: number, shouldBeMerged: boolean) {
    assert(Number.isSafeInteger(number) && number > 0, "Missing PR number");
    const pr = api("/pulls/" + number);
    for (const ref of [pr.head, pr.base]) {
      assert(ref.repo?.full_name === c.repository && String(ref.repo?.id) === c.repositoryId);
      assert.match(ref.sha, /^[0-9a-f]{40}$/);
    }
    assert(pr.number === number && pr.base.ref === "main" && pr.merged === shouldBeMerged);
    assert.equal(pr.html_url, "https://github.com/" + c.repository + "/pull/" + number);
    assert.equal(pr.state, shouldBeMerged ? "closed" : "open");
    const headSha: string = pr.head.sha,
      baseSha: string = pr.base.sha;
    const headTree = git(c, "rev-parse", headSha + "^{tree}").trim();
    const mergeSha: string | null = shouldBeMerged ? pr.merge_commit_sha : null;
    if (shouldBeMerged) {
      assert(mergeSha && /^[0-9a-f]{40}$/.test(mergeSha));
      assert.equal(
        git(c, "show", "-s", "--format=%P", mergeSha).trim(),
        baseSha + " " + headSha,
        "Expected a two-parent checked merge",
      );
      assert.equal(git(c, "rev-parse", mergeSha + "^{tree}").trim(), headTree, "Merge tree differs from reviewed head");
    }
    return {
      number,
      url: pr.html_url as string,
      branch: pr.head.ref as string,
      baseSha,
      headSha,
      headTree,
      headChecks: checks(headSha),
      mergeSha,
      mergeChecks: mergeSha ? checks(mergeSha) : [],
    };
  }
  const implementation = pull(c.implementationPr, true);
  assert.equal(implementation.mergeSha, c.baseSha, "Implementation PR does not match graph base");
  const graph = pull(c.graphPr, merged);
  assert(graph.branch === candidate.metadata.branch && graph.baseSha === c.baseSha, "Graph PR branch or base mismatch");
  assert.equal(git(c, "show", "-s", "--format=%P", graph.headSha).trim(), c.baseSha);
  assert.equal(verifyExportCommit(c, candidate, graph.headSha), graph.headTree);
  if (graph.mergeSha) assert.equal(verifyExportCommit(c, candidate, graph.mergeSha), graph.headTree);
  assert.equal(main.commit.sha, graph.mergeSha ?? c.baseSha, "Main no longer matches the intended release");
  assert.equal(api("/branches/main").commit.sha, main.commit.sha, "Main moved during verification");
  return { owner: user.login as string, ownerId: user.id as number, implementation, graph };
}

export type GitHubEvidence = ReturnType<typeof inspectGitHub>;
