import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/react-vite";

const workspace = new URL("../../../../", import.meta.url);
const { dependencies, devDependencies } = JSON.parse(readFileSync(new URL("package.json", workspace), "utf8"));
const workspaceDependencies = Object.keys({ ...dependencies, ...devDependencies });

const config: StorybookConfig = {
  stories: ["../stories/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-docs"],
  framework: {
    name: "@storybook/react-vite",
    options: { builder: { viteConfigPath: fileURLToPath(new URL("../vite.config.ts", import.meta.url)) } },
  },
  core: { disableTelemetry: true },
  viteFinal: (vite) => ({
    ...vite,
    // Storybook otherwise uses the app directory as Vite's root. Dependencies are installed at the workspace root.
    root: fileURLToPath(workspace),
    resolve: {
      ...vite.resolve,
      dedupe: [...new Set([...(vite.resolve?.dedupe ?? []), ...workspaceDependencies])],
    },
  }),
};

export default config;
