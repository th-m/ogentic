import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Binding, Run } from "./application-store";

export function sha(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex");
}
export function command(cwd: string, args: string[]) {
  const p = Bun.spawnSync(args, {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (p.exitCode !== 0)
    throw Error(
      `${args[0]} ${args[1]} failed: ${p.stderr.toString().slice(-350)}`,
    );
  return p.stdout.toString().trimEnd();
}
export const git = (cwd: string, ...args: string[]) =>
  command(cwd, ["git", "-c", "core.hooksPath=/dev/null", ...args]);
export function allowedPath(file: string, paths: string[]) {
  return (
    file.length < 512 &&
    file
      .split("/")
      .every(
        (p) =>
          /^[a-zA-Z0-9_$@.][a-zA-Z0-9_$@.-]*$/.test(p) &&
          p !== "." &&
          p !== ".." &&
          !/^([.]git|[.]env.*|[.]npmrc|node_modules|.*[.]pem|.*[.]key)$/i.test(
            p,
          ),
      ) &&
    paths.some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p))
  );
}
export function safePath(root: string, path: string, paths: string[]) {
  if (!allowedPath(path, paths)) throw Error("Path not authorized: " + path);
  let file = realpathSync(root);
  for (const segment of path.split("/")) {
    file = join(file, segment);
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (
      st &&
      (st.isSymbolicLink() ||
        (!st.isDirectory() && !st.isFile()) ||
        (st.isFile() && st.nlink > 1) ||
        realpathSync(file) !== file)
    )
      throw Error("Unsafe workspace entry: " + segment);
  }
  return file;
}
export function worktree(run: Run) {
  return resolve(
    process.env.HOME!,
    ".codex",
    "worktrees",
    "ogentic-" + run.id,
    run.repository.split("/")[1]!,
  );
}
export function checkHead(root: string, run: Run, config: Binding) {
  if (
    git(root, "branch", "--show-current") !== run.branch ||
    git(root, "rev-parse", "HEAD") !== (run.commit ?? run.base) ||
    realpathSync(
      git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    ) !==
      realpathSync(
        git(
          config.checkout,
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ),
      )
  )
    throw Error("Branch or revision changed, review before continuing");
}
export function requireEditable(run: Run) {
  if (!["running", "failed", "checked"].includes(run.status))
    throw Error("Run is not editable");
}
export function checkProposal(
  run: Run,
  pr: {
    isDraft: boolean;
    isCrossRepository: boolean;
    headRefName: string;
    headRefOid: string;
    baseRefName: string;
    url: string;
  },
) {
  if (
    pr.isDraft !== true ||
    pr.isCrossRepository !== false ||
    pr.headRefName !== run.branch ||
    pr.headRefOid !== run.commit ||
    pr.baseRefName !== "main" ||
    !pr.url.startsWith("https://github.com/" + run.repository + "/pull/") ||
    (run.pr && run.pr !== pr.url)
  )
    throw Error("Remote pull request does not match the verified draft");
  return pr.url;
}
export function apply(
  root: string,
  run: Run,
  conf: Binding,
  files: { path: string; content: string }[],
) {
  requireEditable(run);
  if (!Array.isArray(files) || !files.length || files.length > 200)
    throw Error("Expect 1 to 200 changes");
  const plan = files.map(({ path, content }) => {
    if (
      typeof content !== "string" ||
      !content.trim() ||
      Buffer.byteLength(content) > 2000000
    )
      throw Error("Invalid file");
    return { file: safePath(root, path, conf.paths), path, content };
  });
  for (const { file, path, content } of plan) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, content, { flag: "wx" });
    renameSync(tmp, file);
    run.files[path] = sha(content);
  }
  run.status = "running";
  run.checks = [];
  delete run.tree;
}
export function stage(
  root: string,
  run: Run,
  config: Binding,
  planned: string[] = [],
) {
  requireEditable(run);
  const names = Object.keys(run.files);
  if (!names.length) throw Error("No worker changes");
  for (const name of names) {
    const value = readFileSync(safePath(root, name, config.paths));
    if (!value.toString().trim() || sha(value) !== run.files[name])
      throw Error("Unexpected edit: " + name);
  }
  git(root, "add", "--", ...names);
  for (const name of planned) {
    if (
      !Object.hasOwn(run.files, name) ||
      !git(root, "ls-files", "--stage", "--", name).startsWith("100")
    )
      throw Error("Missing planned source: " + name);
  }
  for (const file of git(
    root,
    "diff",
    "--cached",
    "--no-renames",
    "--name-only",
    "-z",
    run.base,
  )
    .split("\0")
    .filter(Boolean)) {
    if (!Object.hasOwn(run.files, file) || !allowedPath(file, config.paths))
      throw Error("Unmanaged change: " + file);
  }
  if (
    git(root, "diff", "--name-only") ||
    git(root, "ls-files", "--others", "--exclude-standard")
  )
    throw Error("Untracked or unstaged files need review");
  return git(root, "write-tree");
}
