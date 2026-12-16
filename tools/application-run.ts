// Local Projects adapter. A binding is installed by the operator, never by a web request.
import { Data, Effect } from "effect";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import {
  RunStore,
  publicRun,
  type Run,
  type Binding,
} from "./application-store";
import {
  apply,
  stage,
  checkHead,
  checkProposal,
  requireEditable,
  command,
  git,
  sha,
  worktree,
} from "./application-workspace";
import { validateApplicationGraph } from "./application-graph";

class ApplicationFailure extends Data.TaggedError("ApplicationFailure")<{
  message: string;
}> {}
const [action, project, arg, ...rest] = process.argv.slice(2);
const home = process.env.OGENTIC_RUN_HOME!;
const actor = process.env.OGENTIC_ACTOR;
const repository = process.env.OGENTIC_REPOSITORY;
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const repoRoot = resolve(import.meta.dir, "..");

async function execute() {
  if (
    !project ||
    !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(project) ||
    !actor ||
    !repository ||
    !home
  )
    throw Error("Missing or invalid project binding");
  const store = new RunStore(home);
  const file = join(home, project + ".json");
  const graphDigest = await validateApplicationGraph(project);
  const pin = read(
    join(repoRoot, "harness/projects", project, "registration.json"),
  );
  const evidence = sha(JSON.stringify(pin));
  function binding() {
    const config: Binding = read(file);
    if (
      sha(
        JSON.stringify(
          read(
            join(repoRoot, "harness/projects", project!, "registration.json"),
          ),
        ),
      ) !== evidence ||
      sha(
        readFileSync(
          join(repoRoot, "harness/projects", project!, "graph.json"),
        ),
      ) !== graphDigest
    )
      throw Error("Registration or graph changed during the run");
    if (
      config.repository !== repository ||
      config.repository !== pin.repository ||
      String(config.repositoryId) !== String(pin.repositoryId) ||
      !config.editors.includes(actor!) ||
      !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(config.repository) ||
      config.repository.endsWith("/..") ||
      !config.paths.length
    )
      throw Error("Binding or editor access changed");
    const remote = git(config.checkout, "remote", "get-url", "origin");
    if (
      ![
        `git@github.com:${repository}.git`,
        `https://github.com/${repository}.git`,
        `https://github.com/${repository}`,
      ].includes(remote)
    )
      throw Error("Origin does not match the bound repository");
    if (
      git(config.checkout, "rev-parse", "refs/remotes/origin/main") !==
        pin.baseSha ||
      graphDigest !== pin.graphDigest
    )
      throw Error(
        "Base or graph changed. Refresh the registration before editing",
      );
    return config;
  }
  const config = binding();
  const configDigest = sha(JSON.stringify(config));
  if (action === "list") return store.list(project);
  if (action === "start") {
    for (const source of pin.sourceFiles) {
      if (
        git(config.checkout, "rev-parse", pin.baseSha + ":" + source.path) !==
        source.blobSha
      )
        throw Error("Source evidence mismatch: " + source.path);
    }
    if (!arg?.trim() || arg.length > 4000)
      throw Error("Expected a 1–4000 character intent");
    const id = randomUUID();
    const run: Run = {
      project,
      id,
      intent: arg.trim(),
      actor,
      repository,
      status: "queued",
      base: pin.baseSha,
      graphDigest,
      configDigest,
      branch: "graph/" + project + "-" + id.slice(0, 10),
      updatedAt: new Date().toISOString(),
      checks: [],
      files: {},
      repair: 0,
    };
    store.create(run);
    return publicRun(run);
  }
  if (!arg) throw Error("Missing run ID");
  const id = arg;
  const snapshot = store.read(id, project).run;
  function current(run: Run) {
    if (
      run.actor !== actor ||
      run.repository !== repository ||
      run.base !== pin.baseSha ||
      run.graphDigest !== graphDigest ||
      run.configDigest !== sha(JSON.stringify(binding()))
    )
      throw Error("Run inputs changed. Review before continuing");
  }
  current(snapshot);
  const root = worktree(snapshot);
  if (action === "show")
    return {
      ...publicRun(snapshot),
      root,
      events: store.db
        .query(
          "SELECT stamp,kind,details FROM events WHERE id=? ORDER BY rowid",
        )
        .all(id),
    };
  if (action === "claim") {
    const token = store.claim(id, project);
    writeFileSync(join(home, id + ".lease"), token, { mode: 0o600 });
    if (!existsSync(root)) {
      mkdirSync(dirname(root), { recursive: true });
      git(
        config.checkout,
        "worktree",
        "add",
        "-b",
        snapshot.branch,
        root,
        snapshot.base,
      );
    }
    checkHead(root, snapshot, config);
    return { root, id, branch: snapshot.branch };
  }
  const token = process.env.OGENTIC_LEASE;
  if (!token) throw Error("Provide the worker's OGENTIC_LEASE");
  const update = (fn: (run: Run) => void) =>
    store.mutate(id, project!, token, (run) => {
      current(run);
      checkHead(root, run, config);
      fn(run);
    });
  const tick = () => update(() => {});
  const run = tick();
  if (action === "heartbeat") return publicRun(run);
  if (action === "write" || action === "apply" || action === "code") {
    requireEditable(run);
    let content: string;
    if (action === "code") {
      if (!rest[0] || !rest[1])
        throw Error("Expected a single target path and task");
      const target = rest[0];
      const out = join(home, id + "-" + randomUUID() + ".proposal");
      await child(
        root,
        [
          "codex",
          "exec",
          "--ephemeral",
          "--sandbox",
          "read-only",
          "--output-schema",
          join(repoRoot, "tools/application-proposal.json"),
          "-o",
          out,
          "Propose complete changed text files as JSON only. Do not modify the checkout. Allowed paths: " +
            config.paths.join(", ") +
            ". Project graph " +
            graphDigest +
            ". Overall goal: " +
            run.intent +
            ". Only produce " +
            target +
            " for this step: " +
            rest[1],
        ],
        tick,
      );
      content = readFileSync(out, "utf8");
      const proposal = JSON.parse(content);
      if (proposal.files.length !== 1 || proposal.files[0].path !== target)
        throw Error("Unexpected proposal scope");
    } else content = await Bun.stdin.text();
    const files =
      action === "write"
        ? [{ path: rest[0], content }]
        : JSON.parse(content).files;
    return publicRun(
      update((r) => {
        apply(root, r, config, files);
        store.record(
          r,
          "patch",
          JSON.stringify(
            files.map((f: { path: string }) => [f.path, r.files[f.path]]),
          ),
        );
      }),
    );
  }
  if (action === "check") {
    const name = rest[0];
    if (!name || !Object.hasOwn(config.checks, name))
      throw Error("Unknown configured check");
    const tree = stage(root, run, config, pin.plannedSourceFiles);
    let failed: unknown;
    try {
      await child(root, config.checks[name]!, tick);
    } catch (e) {
      failed = e;
    }
    const checked = update((r) => {
      if (stage(root, r, config, pin.plannedSourceFiles) !== tree)
        throw Error("Change detected during verification");
      if (r.tree !== tree) r.checks = [];
      r.tree = tree;
      r.checks = r.checks
        .filter((c) => c.name !== name)
        .concat({ name, passed: !failed });
      r.status = r.checks.some((c) => !c.passed)
        ? "failed"
        : r.checks.length === Object.keys(config.checks).length
          ? "checked"
          : "running";
      store.record(r, failed ? "failed" : "passed", name + " " + tree);
    });
    if (failed) throw failed;
    return publicRun(checked);
  }
  if (action === "commit") {
    return publicRun(
      update((r) => {
        if (
          r.status !== "checked" ||
          !r.checks.length ||
          stage(root, r, config, pin.plannedSourceFiles) !== r.tree
        )
          throw Error("Verify this tree first");
        git(root, "diff", "--cached", "--check");
        git(
          root,
          "commit",
          "-m",
          `Implement ${project} preview via Ogentic\n\nOgentic-Run: ${id}\nGraph: ${graphDigest}`,
        );
        r.commit = git(root, "rev-parse", "HEAD");
        r.status = "committed";
        store.record(r, "commit", r.commit);
      }),
    );
  }
  if (action === "repair") {
    return publicRun(
      update((r) => {
        if (
          r.status !== "review" ||
          !r.pr ||
          r.repair !== 0 ||
          !rest[0]?.trim()
        )
          throw Error("Need a draft, one repair budget and a reason");
        r.repair = 1;
        delete r.preview;
        delete r.artifact;
        r.status = "running";
        r.checks = [];
        delete r.tree;
        store.record(r, "repair", rest[0].slice(0, 500));
      }),
    );
  }
  if (action === "local-preview") {
    if (
      !run.commit ||
      !["committed", "review"].includes(run.status) ||
      !run.checks.some((c) => c.name === "browser" && c.passed)
    )
      throw Error("Need the browser-checked commit");
    const port = rest[0];
    if (!port || !/^[1-9]\d{3,4}$/.test(port) || Number(port) > 65535)
      throw Error("Expected a local preview port");
    const origin = "http://127.0.0.1:" + port;
    const get = async (path: string) => {
      const response = await fetch(origin + "/" + path, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error("Local preview readback failed");
      return response;
    };
    const version = (await (await get("version.json")).json()) as {
      environment: string;
      revision: string;
      artifact: string;
      files: string[];
    };
    if (
      version.environment !== "local" ||
      version.revision !== run.commit ||
      !Array.isArray(version.files) ||
      version.files.length > 100 ||
      !version.files.includes("index.html")
    )
      throw Error("Local preview must serve the checked revision");
    const hash = createHash("sha256");
    for (const file of version.files) {
      if (!/^(?:assets\/)?[a-zA-Z0-9_-]+\.[\w-]+$/.test(file))
        throw Error("Unexpected preview asset");
      hash
        .update(file + "\0")
        .update(new Uint8Array(await (await get(file)).arrayBuffer()));
    }
    const artifact = hash.digest("hex");
    if (artifact !== version.artifact) throw Error("Local assets changed");
    return publicRun(
      update((r) => {
        if (
          r.commit !== run.commit ||
          r.status !== run.status ||
          git(root, "status", "--porcelain") ||
          git(root, "rev-parse", "HEAD^{tree}") !== r.tree
        )
          throw Error("Tree or run changed");
        if (r.preview !== origin || r.artifact !== artifact) {
          r.preview = origin;
          r.artifact = artifact;
          store.record(
            r,
            "local-preview",
            JSON.stringify({ origin, artifact, commit: r.commit }),
          );
        }
      }),
    );
  }
  if (action === "pr") {
    if (!run.commit || !["committed", "review"].includes(run.status))
      throw Error("Need a verified commit");
    if (git(root, "rev-parse", "HEAD^{tree}") !== run.tree)
      throw Error("Wrong artifact");
    const gh = (...args: string[]) => command(root, ["gh", ...args]);
    if (
      gh("api", "repos/" + repository, "--jq", ".id") !==
      String(pin.repositoryId)
    )
      throw Error("Remote ID changed");
    const remote = "git@github.com:" + repository + ".git";
    if (
      git(root, "ls-remote", remote, "refs/heads/main").split(/\s/)[0] !==
      run.base
    )
      throw Error("Remote main moved");
    const verify = () => {
      const latest = tick();
      if (
        latest.commit !== run.commit ||
        latest.status !== run.status ||
        latest.tree !== run.tree ||
        git(root, "rev-parse", "HEAD^{tree}") !== run.tree ||
        git(root, "status", "--porcelain")
      )
        throw Error("Run changed before publishing");
    };
    const find = () =>
      JSON.parse(
        gh(
          "pr",
          "list",
          "-R",
          repository!,
          "--head",
          run.branch,
          "--base",
          "main",
          "--json",
          "url,headRefOid,isCrossRepository,isDraft,headRefName,baseRefName",
          "--limit",
          "20",
        ),
      ).find(
        (p: { isCrossRepository: boolean }) => p.isCrossRepository === false,
      );
    const prior = find();
    if (prior) {
      const previous = git(root, "rev-parse", "HEAD^");
      checkProposal(
        run.repair && prior.headRefOid === previous
          ? { ...run, commit: previous }
          : run,
        prior,
      );
    } else if (run.pr) throw Error("Draft was closed or moved");
    verify();
    git(root, "push", remote, run.commit + ":refs/heads/" + run.branch);
    if (!prior && !find()) {
      verify();
      gh(
        "pr",
        "create",
        "-R",
        repository,
        "--draft",
        "--head",
        run.branch,
        "--base",
        "main",
        "--title",
        project + " serverless preview",
        "--body",
        `Ogentic run ${id}\n\nLocally verified tree ${run.tree} with ${run.checks.map((c) => c.name).join(", ")}. See PREVIEW.md for the local play path and the separate hosted verification gates. No cloud deployment or production release.`,
      );
    }
    const pr = find();
    if (!pr) throw Error("PR head did not reconcile");
    checkProposal(run, pr);
    return publicRun(
      update((r) => {
        r.pr = pr.url;
        r.status = "review";
        store.record(r, "pull-request", pr.url);
      }),
    );
  }
  throw Error("Unknown command");
}

async function child(cwd: string, args: string[], heartbeat: () => unknown) {
  const env = Object.fromEntries(
    [
      "PATH",
      "HOME",
      "TMPDIR",
      "LANG",
      "RUSTUP_HOME",
      "CARGO_HOME",
      "CI",
    ].flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : [])),
  );
  const p = Bun.spawn(args, {
    cwd,
    env,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "ignore",
  });
  const clock = setInterval(() => {
    try {
      heartbeat();
    } catch {
      p.kill();
    }
  }, 30000);
  try {
    if ((await p.exited) !== 0) throw Error(args[0] + " failed");
  } finally {
    clearInterval(clock);
  }
}

const program = Effect.tryPromise({
  try: execute,
  catch: (e) =>
    new ApplicationFailure({
      message: e instanceof Error ? e.message : "Run failed",
    }),
});
await Effect.runPromise(
  Effect.match(program, {
    onFailure: (e) => {
      console.error(e.message);
      process.exitCode = 1;
    },
    onSuccess: (value) => console.log(JSON.stringify(value)),
  }),
);
