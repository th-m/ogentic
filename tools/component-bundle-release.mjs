import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function componentBundleRelease(projectRoot, format) {
  const projectSlug = "ogentic-homepage";
  const graphDirectory = join(projectRoot, "harness/projects", projectSlug);
  const graph = await readFile(join(graphDirectory, "graph.json"));
  const graphDigest = createHash("sha256").update(graph).digest("hex");
  const projectionPath = join(projectRoot, "apps/ogentic/web/platform-components.generated.json");
  const projection = JSON.parse(await readFile(projectionPath, "utf8"));
  if (projection.revisionId !== graphDigest) {
    throw new Error("The compiled platform projection does not match the source graph. Rebuild the application.");
  }

  let verifiedExport = false;
  try {
    const receipt = JSON.parse(await readFile(join(graphDirectory, "manifest.json"), "utf8"));
    if (receipt.format !== "ogentic.harness.graph-export.v1" || receipt.projectSlug !== projectSlug || receipt.digest !== graphDigest) {
      throw new Error("The component graph export manifest does not match the bundled graph.");
    }
    verifiedExport = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const commit = process.env.OGENTIC_PLATFORM_RELEASE_COMMIT ?? null;
  if (commit !== null && !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error("OGENTIC_PLATFORM_RELEASE_COMMIT must be an exact Git commit SHA.");
  }
  return { format, projectSlug, commit, graphDigest, verifiedExport };
}
