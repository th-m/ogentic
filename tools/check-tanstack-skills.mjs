import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const intent = "node_modules/@tanstack/intent";
const skills = [
  ["@tanstack/react-start", "lifecycle/migrate-from-nextjs"],
  ["@tanstack/router-core", "router-core/type-safety"],
];

try {
  const { packages } = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const lockedIntent = packages[intent];
  const cli = lockedIntent?.bin?.intent && join(root, intent, lockedIntent.bin.intent);
  if (!cli || !existsSync(cli)) {
    throw new Error("Missing the workspace's pinned @tanstack/intent CLI. Restore dependencies with npm ci --include=dev.");
  }
  const installedIntent = JSON.parse(readFileSync(join(root, intent, "package.json"), "utf8"));
  if (installedIntent.version !== lockedIntent.version) {
    throw new Error("Installed @tanstack/intent differs from the lockfile. Restore dependencies with npm ci --include=dev.");
  }

  for (const [name, skill] of skills) {
    const id = `${name}#${skill}`;
    const runtimeFlags = process.versions.bun ? ["--no-env-file", "--no-install"] : [];
    const result = JSON.parse(execFileSync(process.execPath, [...runtimeFlags, cli, "load", id, "--json"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }));
    const packagePath = relative(root, resolve(root, result.packageRoot)).split(sep).join("/");
    const lockedVersion = packages[packagePath]?.version;
    if (result.source !== "local" || result.package !== name || result.skill !== skill
      || !result.content?.trim() || !lockedVersion || result.version !== lockedVersion) {
      throw new Error(`Expected ${id} from a readable skill in the locked local package.`);
    }
    console.log(`Loaded ${id} (${result.version})`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
