import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { RunStore, type Binding, type Run } from "../application-store";
import {
  apply,
  checkHead,
  checkProposal,
  stage,
  git,
  allowedPath,
} from "../application-workspace";

let root: string, run: Run, config: Binding, store: RunStore;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ogentic-run-")));
  const checkout = join(root, "repo");
  git(root, "init", "-q", "-b", "graph/proof", "repo");
  git(
    checkout,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.org",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--allow-empty",
    "-m",
    "base",
  );
  config = {
    checkout,
    paths: ["app/"],
    editors: ["fixture"],
    checks: { test: ["bun", "test"] },
    repository: "test/demo",
    repositoryId: "9",
  };
  run = {
    id: "test",
    project: "demo",
    actor: "fixture",
    branch: "graph/proof",
    intent: "test",
    base: git(checkout, "rev-parse", "HEAD"),
    repository: config.repository,
    status: "queued",
    configDigest: "pinned",
    graphDigest: "graph",
    updatedAt: "",
    files: {},
    checks: [],
    repair: 0,
  };
  store = new RunStore(root);
  store.create(run);
});
afterEach(() => {
  store.db.close();
  rmSync(root, { recursive: true, force: true });
});
test("lease loss fences stale workers and preserves the existing run", () => {
  const token = store.claim(run.id, "demo", 1);
  expect(() => store.claim(run.id, "demo", 100)).toThrow();
  store.mutate(
    run.id,
    "demo",
    token,
    (r) => {
      r.pr = "https://github.com/test/demo/pull/1";
    },
    120,
  );
  expect(store.list("demo")[0]?.status).toBe("waiting");
  const next = store.claim(run.id, "demo", 400000);
  expect(() =>
    store.mutate(
      run.id,
      "demo",
      token,
      (r) => {
        r.pr = "changed";
      },
      400001,
    ),
  ).toThrow();
  expect(store.mutate(run.id, "demo", next, () => {}, 400002).pr).toEndWith(
    "/1",
  );
  expect(() => store.read(run.id, "other")).toThrow();
});
test("worker can stage only changes it wrote into the pinned repository", () => {
  const token = store.claim(run.id, "demo");
  const repo = config.checkout;
  checkHead(repo, run, config);
  const result = store.mutate(run.id, "demo", token, (r) => {
    apply(repo, r, config, [
      { path: "app/hello.ts", content: "export const greeting = 'hello';" },
    ]);
    r.tree = stage(repo, r, config);
  });
  expect(result.tree).toHaveLength(40);
  expect(git(repo, "diff", "--cached", "--name-only")).toBe("app/hello.ts");
  writeFileSync(join(repo, "extra"), "oops");
  git(repo, "add", "extra");
  expect(() => stage(repo, result, config)).toThrow("Unmanaged");
  writeFileSync(join(repo, "app/hello.ts"), "other");
  expect(() => stage(repo, result, config)).toThrow("Unexpected");
  git(repo, "switch", "-c", "other");
  expect(() => checkHead(repo, result, config)).toThrow("Branch");
});
test("path prefixes, secret files, aliases and symlinks cannot escape scope", () => {
  for (const path of [
    "app/../x",
    "app/.git/config",
    ".env",
    "app/.env.local",
    "app/.npmrc",
    "app2/x",
    "/app/x",
    "app//x",
    "app/./b",
    "app/x.key",
  ])
    expect(allowedPath(path, config.paths)).toBe(false);
  symlinkSync(root, join(config.checkout, "app"));
  run.status = "running";
  expect(() =>
    apply(config.checkout, run, config, [
      { path: "app/escape", content: "escape" },
    ]),
  ).toThrow("Unsafe");
  expect(() => readFileSync(join(root, "escape"))).toThrow();
});
test("checks cannot reopen submitted work or silently omit planned files", () => {
  run.status = "running";
  expect(() =>
    apply(config.checkout, run, config, [{ path: "app/empty", content: "  " }]),
  ).toThrow("Invalid file");
  apply(config.checkout, run, config, [{ path: "app/code", content: "ok" }]);
  expect(() => stage(config.checkout, run, config, ["app/missing"])).toThrow(
    "Missing planned",
  );
  expect(stage(config.checkout, run, config, ["app/code"])).toHaveLength(40);
  for (const status of ["committed", "review", "verified"] as const) {
    run.status = status;
    expect(() => stage(config.checkout, run, config)).toThrow("not editable");
    expect(() =>
      apply(config.checkout, run, config, [
        { path: "app/code", content: "bad" },
      ]),
    ).toThrow("not editable");
  }
});
test("pull request adoption requires the same repository, draft, branch, base and commit", () => {
  run.commit = "a".repeat(40);
  const draft = {
    url: "https://github.com/test/demo/pull/3",
    isDraft: true,
    isCrossRepository: false,
    headRefName: run.branch,
    headRefOid: run.commit,
    baseRefName: "main",
  };
  expect(checkProposal(run, draft)).toBe(draft.url);
  for (const change of [
    { isCrossRepository: true },
    { isDraft: false },
    { headRefName: "other" },
    { baseRefName: "other" },
    { headRefOid: "b".repeat(40) },
    { url: "https://github.com/other/demo/pull/3" },
  ])
    expect(() => checkProposal(run, { ...draft, ...change })).toThrow("draft");
});
