import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { Brand } from "@/components/navbar";
import { Container } from "@/components/container";
import { renderPublishedRoute } from "../platform/render-published-route";
import { privateProjectHeaders } from "../project-navigation";

export const Route = createFileRoute("/projects")({
  headers: () => privateProjectHeaders,
  component: ProjectsLayout,
});

function ProjectsLayout() {
  return renderPublishedRoute("/projects", {
    "projects-layout": ({ slot }) => (
      <>
        <header className="border-b bg-background">
          <Container className="flex min-h-16 items-center gap-6">
            <Brand />
            <Link className="rounded-sm text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" to="/projects">
              Projects
            </Link>
          </Container>
        </header>
        <main>{slot("content")}</main>
      </>
    ),
    "route-outlet": () => <Outlet />,
  });
}
