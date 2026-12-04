import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveAppSpec } from "../contracts/domains/projects/api-components.ts";

const root = new URL("../", import.meta.url);
const files = globSync("apps/*/*/app-spec.ts", { cwd: fileURLToPath(root) }).sort();
const appIds = new Set();

if (!files.length) throw new Error("No app specifications found under apps/*/*/app-spec.ts");

for (const file of files) {
  try {
    const { appSpec } = await import(new URL(file, root).href);
    if (!appSpec?.id?.trim()) throw new Error("Expected an appSpec export with a nonempty app ID");
    if (appIds.has(appSpec.id)) throw new Error(`Duplicate app ID "${appSpec.id}"`);
    appIds.add(appSpec.id);
    const { apis, supabaseResources } = resolveAppSpec(appSpec);
    console.log(`${file} · ${apis.length} API component(s), ${supabaseResources.length} Supabase integration resource(s) validated`);
  } catch (error) {
    const messages = [];
    for (let issue = error; issue; issue = issue.cause) {
      messages.push(issue instanceof Error ? issue.message : String(issue));
    }
    console.error(`${file} · ${messages.join(" → ")}`);
    process.exitCode = 1;
  }
}
