import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { Brand } from "@/components/navbar";
import { Container } from "@/components/container";
import { privateProjectHeaders } from "../project-navigation";

export const Route = createFileRoute("/projects")({
  headers: () => privateProjectHeaders,
  component: ProjectsLayout,
});

function ProjectsLayout() {
  return (
    <>
      <header className="border-b bg-background">
        <Container className="flex min-h-16 items-center gap-6">
          <Brand />
          <Link className="rounded-sm text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" to="/projects">
            Projects
          </Link>
        </Container>
      </header>
      <main><Outlet /></main>
    </>
  );
}
