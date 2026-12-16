import { serve } from "srvx";
import { staticMiddleware } from "srvx/static";

process.env.NODE_ENV ||= "production";
const { default: app } = await import("./dist/server/server.js");
const client = process.argv[2];

function health(request, next) {
  if ((request.method !== "GET" && request.method !== "HEAD") || new URL(request.url).pathname !== "/healthz") {
    return next();
  }
  return new Response(request.method === "HEAD" ? null : JSON.stringify({
    status: "ok",
    runtime: process.versions.bun ? "bun" : "node",
  }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

function clientAssets(dir) {
  const files = staticMiddleware({ dir });
  return async (request, next) => {
    const response = await files(request, () => null);
    if (!response) return next();
    if (response.status < 400 && new URL(request.url).pathname.startsWith("/assets/")) {
      response.headers.set("cache-control", "public, max-age=31536000, immutable");
    }
    return response;
  };
}

serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4173),
  middleware: client ? [health, clientAssets(client)] : [health],
  fetch: app.fetch,
});
