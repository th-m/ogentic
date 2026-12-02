import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const workspace = resolve(import.meta.dirname, "..");
const localEnvironment = resolve(workspace, ".env.local");
if (existsSync(localEnvironment)) process.loadEnvFile(localEnvironment);

const nextConfig: NextConfig = {
  devIndicators: false,
  turbopack: {
    root: workspace,
  },
};

export default nextConfig;
