import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const web = fileURLToPath(new URL("./", import.meta.url));
const workspace = new URL("../../../", import.meta.url);
const localEnvironment = fileURLToPath(new URL(".env.local", workspace));

export default defineConfig(({ command, mode }) => {
  if (command === "serve" && mode === "development" && existsSync(localEnvironment)) {
    process.loadEnvFile(localEnvironment);
  }

  return {
    root: web,
    server: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
      allowedHosts: ["app.ogentic.localhost"],
    },
    resolve: {
      alias: {
        "@": web,
        "@contracts": fileURLToPath(new URL("contracts/", workspace)),
        "@features": fileURLToPath(new URL("features/", workspace)),
      },
    },
    plugins: [tanstackStart(), react()],
  };
});
