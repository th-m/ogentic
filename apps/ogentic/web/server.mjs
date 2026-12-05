import { serve } from "srvx";
import { staticMiddleware } from "srvx/static";

process.env.NODE_ENV ||= "production";
const { default: app } = await import("./dist/server/server.js");
const client = process.argv[2];

serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4173),
  middleware: client ? [staticMiddleware({ dir: client })] : [],
  fetch: app.fetch,
});
