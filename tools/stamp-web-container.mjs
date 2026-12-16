import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { componentBundleRelease } from "./component-bundle-release.mjs";

const root = resolve(import.meta.dirname, "..");
const release = await componentBundleRelease(root, "ogentic.ecs.component-image.v1");
await writeFile(resolve(root, "apps/ogentic/web/dist/ogentic-component-release.json"), `${JSON.stringify(release, null, 2)}\n`);
