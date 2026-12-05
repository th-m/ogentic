import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { contributeServer } from "@aws-amplifygen3/adapter-nodejs";
import { validateHostingManifest } from "@aws-amplifygen3/deployment-manifest";

const projectRoot = resolve(import.meta.dirname, "..");
const web = join(projectRoot, "apps/ogentic/web");
const output = join(web, ".amplify");
const projectSlug = "ogentic-homepage";
const graphDirectory = join(projectRoot, "harness/projects", projectSlug);

async function componentRelease() {
  const graph = await readFile(join(graphDirectory, "graph.json"));
  const graphDigest = createHash("sha256").update(graph).digest("hex");
  const projection = JSON.parse(await readFile(join(web, "platform-components.generated.json"), "utf8"));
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
  return { format: "ogentic.amplify.component-bundle.v1", projectSlug, commit, graphDigest, verifiedExport };
}

const release = await componentRelease();
const staging = await mkdtemp(join(web, ".amplify-staging-"));

try {
  const { compute, routes } = await contributeServer({
    projectRoot,
    outputDir: staging,
    servers: { default: { entrypoint: "apps/ogentic/web/server.mjs" } },
  });
  await cp(join(web, "dist/client"), join(staging, "static"), { recursive: true });

  const manifest = {
    version: 1,
    compute,
    staticAssets: "static",
    routes: [
      {
        source: "^/assets/.*$",
        methods: ["GET", "HEAD"],
        target: { kind: "static", cacheControl: "public, max-age=31536000, immutable" },
      },
      {
        source: "^/.*$",
        methods: ["GET", "HEAD"],
        target: { kind: "static" },
        fallback: { kind: "compute", computeName: "default" },
      },
      ...routes,
    ],
  };

  validateHostingManifest(manifest);
  await writeFile(join(staging, "deployment-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(staging, "compute/default/ogentic-component-release.json"), `${JSON.stringify(release, null, 2)}\n`);
  await rm(output, { recursive: true, force: true });
  await rename(staging, output);
} finally {
  await rm(staging, { recursive: true, force: true });
}
