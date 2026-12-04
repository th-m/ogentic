import type { ReactNode } from "react";
import { Brand } from "@/components/navbar";
import { Container } from "@/components/container";

export default function ProjectsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="border-b bg-background">
        <Container className="flex min-h-16 items-center gap-6">
          <Brand />
          <a className="rounded-sm text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" href="/projects">
            Projects
          </a>
        </Container>
      </header>
      <main>{children}</main>
    </>
  );
}
