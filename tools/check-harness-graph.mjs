import { globSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { compileHarnessGraph } from "../contracts/harness/graph.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const paths = process.argv.slice(2);
const files = paths.length
  ? paths.map((path) => resolve(path))
  : globSync("apps/*/*/harness-graph.json", { cwd: root }).sort().map((path) => resolve(root, path));

if (!files.length) throw new Error("No harness graphs found under apps/*/*/harness-graph.json");

for (const path of files) {
  const name = relative(root, path);
  try {
    const graph = JSON.parse(readFileSync(path, "utf8"));
    const result = Effect.runSync(Effect.either(compileHarnessGraph(graph)));
    if (result._tag === "Left") throw result.left;
    console.log(`${name} · ${graph.nodes.length} nodes and ${graph.relationships?.length ?? 0} relationships validated`);
  } catch (error) {
    console.error(`${name} · ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
