import { createFileRoute } from "@tanstack/react-router";
import { projectApi } from "../server/project-api.server";

export const Route = createFileRoute("/v1/projects/$projectSlug/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => projectApi(request, params.projectSlug, params._splat),
      PATCH: ({ request, params }) => projectApi(request, params.projectSlug, params._splat),
      POST: ({ request, params }) => projectApi(request, params.projectSlug, params._splat),
    },
  },
});
