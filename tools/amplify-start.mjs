import { cp, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { contributeServer } from "@aws-amplifygen3/adapter-nodejs";
import { validateHostingManifest } from "@aws-amplifygen3/deployment-manifest";
import { componentBundleRelease } from "./component-bundle-release.mjs";

const projectRoot = resolve(import.meta.dirname, "..");
const web = join(projectRoot, "apps/ogentic/web");
const output = join(web, ".amplify");
const release = await componentBundleRelease(projectRoot, "ogentic.amplify.component-bundle.v1");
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
