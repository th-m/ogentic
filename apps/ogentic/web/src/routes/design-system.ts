import { createFileRoute } from "@tanstack/react-router";
import { publishedRouteProps } from "../platform/published-platform";

export const Route = createFileRoute("/design-system")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const path = publishedRouteProps("/design-system", "design-system-catalog")?.path;
        if (typeof path !== "string" || !/^\/design-system\/catalog\/(?:[\w-]+\/)*[\w.-]+\.html$/.test(path)) {
          return new Response("The design system is temporarily unavailable.", { status: 503 });
        }
        const { search } = new URL(request.url);
        return new Response(null, {
          status: 307,
          headers: { Location: `${path}${search}` },
        });
      },
    },
  },
});
