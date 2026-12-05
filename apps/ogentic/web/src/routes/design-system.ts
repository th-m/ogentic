import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/design-system")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const { search } = new URL(request.url);
        return new Response(null, {
          status: 307,
          headers: { Location: `/design-system/catalog/index.html${search}` },
        });
      },
    },
  },
});
