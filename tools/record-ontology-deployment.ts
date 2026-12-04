import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const [project, environment, commit, ...extra] = process.argv.slice(2);
const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;
if (extra.length || !project || project.length > 63 || !slug.test(project)
  || !environment || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(environment)
  || !commit || !/^[0-9a-f]{40}$/.test(commit)) {
  throw new Error("Usage: npm run ontology:deployed -- PROJECT ENVIRONMENT DEPLOYED_COMMIT_SHA");
}

const url = process.env.OGENTIC_ONTOLOGY_RELEASE_DATABASE_URL;
if (!url) throw new Error("Set OGENTIC_ONTOLOGY_RELEASE_DATABASE_URL for the deployment reporter");

const root = fileURLToPath(new URL("../", import.meta.url));
const manifestPath = commit + ":ontology/projects/" + project + "/generated/manifest.json";
const manifest: { revision?: unknown } = JSON.parse(
  execFileSync("git", ["show", manifestPath], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }),
);
if (typeof manifest.revision !== "string" || !/^[0-9a-f]{64}$/.test(manifest.revision)) {
  throw new Error("The deployed commit is missing a valid ontology revision digest");
}

const sql = postgres(url, { max: 1, connect_timeout: 10 });
try {
  const [result] = await sql<{ recorded: boolean }[]>`
    select ontology_private.record_deployed(
      ${project}, ${environment}, ${commit}, ${manifest.revision}
    ) as recorded
  `;
  if (!result?.recorded) {
    process.exitCode = 1;
    console.error("The commit and verified revision do not have a successful, reconciled merge.");
  } else {
    console.log(`Recorded ${project} deployment to ${environment} at ${commit}.`);
  }
} catch {
  process.exitCode = 1;
  console.error("Could not record the verified ontology deployment.");
} finally {
  await sql.end();
}
