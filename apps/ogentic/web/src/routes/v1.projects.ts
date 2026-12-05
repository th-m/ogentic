import { createFileRoute } from "@tanstack/react-router";
import { listProjects } from "../server/project-api.server";

export const Route = createFileRoute("/v1/projects")({
  server: { handlers: { GET: ({ request }) => listProjects(request) } },
});
