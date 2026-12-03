import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const workspace = resolve(import.meta.dirname, "../../..");
const localEnvironment = resolve(workspace, ".env.local");
if (existsSync(localEnvironment)) process.loadEnvFile(localEnvironment);

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: ["app.ogentic.localhost"],
  async redirects() {
    return [
      {
        source: "/design-system",
        destination: "/design-system/catalog/index.html",
        permanent: false,
      },
      ...(process.env.NODE_ENV === "development" ? [{
        source: "/ide",
        has: [{ type: "host" as const, value: "(?:127\\.0\\.0\\.1|localhost)" }],
        destination: "http://app.ogentic.localhost:4173/ide",
        permanent: false,
      }] : []),
    ];
  },
  turbopack: {
    root: workspace,
  },
};

export default nextConfig;
