import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveAppSpec, type AppSpec } from "../contracts/domains/projects/api-components.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const [baseFlag, baseReference, ...extra] = process.argv.slice(2);
if (extra.length || baseFlag && (baseFlag !== "--base" || !baseReference)) {
  throw new Error("Usage: npm run check:ontologies [-- --base GIT_REF]");
}

const base = baseReference ? git(["rev-parse", "--verify", "--end-of-options", baseReference + "^{commit}"]).trim() : null;
const projects = directories("ontology/projects")
  .filter((project) => existsSync(join(root, "ontology/projects", project, "schema")));
if (!projects.length) throw new Error("No project ontologies were found");

const scratch = mkdtempSync(join(tmpdir(), "ogentic-ontology-check-"));
const entities = new Set<string>();
try {
  for (const project of projects) {
    const path = `ontology/projects/${project}`;
    const basePath = base ? writeBase(base, path, project) : null;
    const cargo = process.env.OGENTIC_CARGO ?? "cargo";
    const args = [
      "run", "--locked", "--quiet", "--manifest-path", "ontology/Cargo.toml", "-p", "ogentic-ontology",
      "--", "check", "--project", path,
    ];
    if (basePath) args.push("--base", basePath);

    const result = spawnSync(cargo, args, { cwd: root, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
    const manifest = JSON.parse(readFileSync(join(root, path, "generated/manifest.json"), "utf8")) as {
      entities: Record<string, unknown>;
    };
    for (const iri of Object.keys(manifest.entities)) entities.add(iri);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (!process.exitCode) {
  const appSpecs = directories("apps").flatMap((group) =>
    directories(`apps/${group}`).map((app) => `apps/${group}/${app}/app-spec.ts`),
  ).filter((file) => existsSync(join(root, file)));
  for (const file of appSpecs) {
    const { appSpec } = await import(pathToFileURL(join(root, file)).href) as { appSpec: AppSpec };
    resolveAppSpec(appSpec);
    for (const binding of appSpec.ontologyBindings ?? []) {
      if (!entities.has(binding.entityIri)) {
        throw new Error(`${file} binds ${binding.module} to unknown verified entity ${binding.entityIri}`);
      }
      if (!statSync(join(root, binding.module), { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`${file} binds a missing module ${binding.module}`);
      }
    }
  }
}

function directories(path: string): string[] {
  return readdirSync(join(root, path), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function git(args: string[]): string {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || "Git command failed");
  return result.stdout;
}

function writeBase(commit: string, projectPath: string, project: string): string | null {
  const manifest = projectPath + "/generated/manifest.json";
  if (!git(["ls-tree", "--name-only", commit, "--", manifest]).trim()) return null;
  const path = join(scratch, project + ".json");
  writeFileSync(path, git(["show", commit + ":" + manifest]), "utf8");
  return path;
}
