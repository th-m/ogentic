import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Effect } from "effect";
import { AipError } from "@contracts/domains/projects/aip";
import { applicationRunIntentLimit, decodeApplicationRun, decodeApplicationRuns, isLoopbackHostname } from "@/lib/application-runs";
import { aipReply, invalidArgument, readAipJson, respondAip } from "./aip.server";
import { requireProjectEditor } from "./project-ontology.server";

const execute = promisify(execFile);
// Resolve the operator's local workspace command at runtime. The TypeScript
// worker and its SQLite store must stay outside the Amplify server bundle.
const workerScript = "application:run";

function localRunHome(request: Request) {
  const home = process.env.OGENTIC_RUN_HOME?.trim();
  return isLoopbackHostname(new URL(request.url).hostname) ? home : undefined;
}

async function findToolRoot() {
  let directory = process.cwd();
  while (true) {
    const manifest = await readFile(join(directory, "package.json"), "utf8").catch(() => undefined);
    if (manifest) {
      const pkg = JSON.parse(manifest);
      if (pkg.name === "ogentic-homepage" && typeof pkg.scripts?.[workerScript] === "string") return directory;
    }
    const parent = dirname(directory);
    if (parent === directory) throw new Error("Application run tool is missing");
    directory = parent;
  }
}

export async function applicationRunsEnabled(request: Request, project: string) {
  const home = localRunHome(request);
  if (!home) return false;
  const access = await aipReply(requireProjectEditor(project), request.signal);
  if (!access.ok) return false;
  const root = await findToolRoot().catch(() => undefined);
  if (!root) return false;
  const binding = await stat(resolve(root, home, `${project}.json`)).catch(() => undefined);
  return binding?.isFile() ?? false;
}

async function runTool(home: string, actor: string, repository: string, project: string, intent?: string, signal?: AbortSignal) {
  const root = await findToolRoot();
  const executable = process.versions.bun ? process.execPath : "bun";
  const action = intent === undefined ? ["list", project] : ["start", project, intent];
  const { PATH, HOME, XDG_CONFIG_HOME, TMPDIR } = process.env;
  const { stdout } = await execute(executable, ["--no-env-file", "--no-install", "run", "--silent", workerScript, ...action], {
    cwd: root,
    env: { PATH, HOME, XDG_CONFIG_HOME, TMPDIR, OGENTIC_RUN_HOME: resolve(root, home), OGENTIC_ACTOR: actor, OGENTIC_REPOSITORY: repository },
    signal,
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const value: unknown = JSON.parse(stdout);
  return intent === undefined ? decodeApplicationRuns(value, project, repository) : decodeApplicationRun(value, project, repository);
}

export function applicationRunsApi(request: Request, project: string) {
  const work = Effect.gen(function* () {
    const home = localRunHome(request);
    if (!home) return yield* new AipError({ code: "NOT_FOUND", reason: "PROJECT_RESOURCE_NOT_FOUND", message: "Project resource not found." });
    const start = request.method === "POST";
    if (start && request.headers.get("origin") !== new URL(request.url).origin) {
      return yield* new AipError({ code: "PERMISSION_DENIED", reason: "SAME_ORIGIN_REQUIRED", message: "Start an application run from the Projects page." });
    }
    const { actor, repository } = yield* requireProjectEditor(project);
    let intent: string | undefined;
    if (start) {
      const body = yield* readAipJson(request);
      intent = typeof body.intent === "string" ? body.intent.trim() : "";
      if (!intent || intent.length > applicationRunIntentLimit || intent.includes("\0")) {
        return yield* invalidArgument("INVALID_APPLICATION_RUN_INTENT", `Enter an intent between 1 and ${applicationRunIntentLimit} characters.`);
      }
    }

    return yield* Effect.tryPromise({
      try: (signal) => runTool(home, actor, repository, project, intent, start ? undefined : signal),
      catch: () => new AipError({
        code: "UNAVAILABLE",
        reason: "APPLICATION_RUN_UNAVAILABLE",
        message: start ? "The local tool could not start the run. Refresh the list before trying again." : "The local tool could not list application runs.",
      }),
    });
  });
  return respondAip(request, work);
}
