import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const [project, environment, commit, eventId, action, artifactDigest, mode, ...extra] = process.argv.slice(2);
const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const check = mode === "--check";
if (extra.length || !project || project.length > 63 || !slug.test(project)
  || !environment || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(environment)
  || !commit || !/^[0-9a-f]{40}$/.test(commit) || !eventId || !uuid.test(eventId)
  || (action !== "record" && action !== "rollback")
  || (artifactDigest !== undefined && !/^[0-9a-f]{64}$/.test(artifactDigest))
  || (mode !== undefined && (!check || artifactDigest === undefined))) {
  throw new Error("Usage: node --experimental-strip-types tools/record-component-graph-activation.ts PROJECT ENVIRONMENT COMMIT_SHA DEPLOYMENT_EVENT_UUID record|rollback [ARTIFACT_SHA [--check]]");
}

const url = process.env.OGENTIC_COMPONENT_GRAPH_RELEASE_DATABASE_URL;
if (!url) throw new Error("Set OGENTIC_COMPONENT_GRAPH_RELEASE_DATABASE_URL for the activation reporter");

const root = fileURLToPath(new URL("../", import.meta.url));
const exportPath = `${commit}:harness/projects/${project}`;
const graph = execFileSync("git", ["show", `${exportPath}/graph.json`], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
const manifest: { digest?: unknown; format?: unknown; projectSlug?: unknown } = JSON.parse(execFileSync(
  "git", ["show", `${exportPath}/manifest.json`], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
));
const digest = createHash("sha256").update(graph).digest("hex");
if (manifest.format !== "ogentic.harness.graph-export.v1" || manifest.projectSlug !== project || manifest.digest !== digest) {
  throw new Error("The deployed commit does not contain the matching verified component graph export");
}

const sql = postgres(url, { max: 1, connect_timeout: 10 });
try {
  const [result] = artifactDigest === undefined
    ? await sql<{ accepted: boolean }[]>`
      select component_graph_private.record_activation(
        ${project}, ${environment}, ${commit}, ${digest}, ${eventId}::uuid, ${action}
      ) as accepted
    `
    : check
      ? await sql<{ accepted: boolean }[]>`
        select component_graph_private.activation_is_eligible(
          ${project}, ${environment}, ${commit}, ${digest}, ${action}, ${artifactDigest}
        ) as accepted
      `
      : await sql<{ accepted: boolean }[]>`
        select component_graph_private.record_bundle_activation(
          ${project}, ${environment}, ${commit}, ${digest}, ${eventId}::uuid, ${action}, ${artifactDigest}
        ) as accepted
      `;
  if (!result?.accepted) {
    console.error("The commit has no matching checked graph release or the artifact is ineligible for this activation.");
    process.exitCode = 1;
  } else if (check) {
    console.log(`Verified the checked graph release for ${project} in ${environment} at ${commit}.`);
  } else {
    console.log(`Recorded ${project} activation in ${environment} at ${commit}.`);
  }
} catch {
  console.error(check ? "Could not check the component graph release." : "Could not record the component graph activation.");
  process.exitCode = 1;
} finally {
  await sql.end();
}
