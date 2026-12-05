import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const homepage = fileURLToPath(new URL("./", import.meta.url));
const workspace = new URL("../../../", import.meta.url);

export default defineConfig({
  // The catalog builds into the web app's public assets, so copying that directory would recurse.
  publicDir: false,
  css: { postcss: homepage },
  resolve: {
    alias: {
      "@": homepage,
      "@contracts": fileURLToPath(new URL("contracts/", workspace)),
      "@features": fileURLToPath(new URL("features/", workspace)),
    },
  },
});
