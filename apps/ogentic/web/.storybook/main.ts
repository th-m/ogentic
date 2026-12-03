import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/nextjs-vite";

const workspace = new URL("../../../../", import.meta.url);
const { dependencies, devDependencies } = JSON.parse(readFileSync(new URL("package.json", workspace), "utf8"));
const workspaceDependencies = Object.keys({ ...dependencies, ...devDependencies });

const config: StorybookConfig = {
  stories: ["../stories/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-docs"],
  framework: "@storybook/nextjs-vite",
  core: { disableTelemetry: true },
  viteFinal: (vite) => ({
    ...vite,
    // Storybook otherwise uses the app directory as Vite's root. Dependencies are installed at the workspace root.
    root: fileURLToPath(workspace),
    build: {
      ...vite.build,
      rollupOptions: {
        ...vite.build?.rollupOptions,
        // Tabler's icon barrel can exhaust file descriptors in the Amplify builder.
        maxParallelFileOps: 32,
      },
    },
    resolve: {
      ...vite.resolve,
      dedupe: [...new Set([...(vite.resolve?.dedupe ?? []), ...workspaceDependencies])],
    },
  }),
};

export default config;
