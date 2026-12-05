import { createFileRoute } from "@tanstack/react-router";
import { homepageResponse } from "@/lib/homepage-response";

export const Route = createFileRoute("/api/homepage")({
  server: {
    handlers: {
      GET: ({ request }) => homepageResponse(request),
    },
  },
});
