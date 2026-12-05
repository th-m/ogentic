import { createFileRoute } from "@tanstack/react-router";
import { homepageResponse } from "@/lib/homepage-response";

export const Route = createFileRoute("/v1/pages/$page")({
  server: { handlers: { GET: ({ request, params: { page } }) => homepageResponse(request, page) } },
});
