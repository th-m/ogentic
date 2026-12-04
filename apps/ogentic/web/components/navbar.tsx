import { IconArrowUpRight, IconTopologyStar3 } from "@tabler/icons-react";
import { Container } from "./container";
import { Button } from "./ui/button";

export function Brand() {
  return (
    <a href="/" className="inline-flex items-center gap-2.5 font-display text-xl font-bold tracking-tight" aria-label="Ogentic home">
      <span className="grid size-8 place-items-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
        <IconTopologyStar3 size={19} stroke={1.75} aria-hidden="true" />
      </span>
      Ogentic
    </a>
  );
}

export function Navbar() {
  return (
    <header className="border-b bg-background">
      <Container className="flex min-h-17 flex-wrap items-center justify-between gap-x-5 gap-y-2 py-3">
        <Brand />
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-medium text-muted-foreground sm:gap-x-7">
          <a className="hover:text-foreground" href="/#capabilities">Capabilities</a>
          <a className="hover:text-foreground" href="/#audience">Who it’s for</a>
          <a className="hover:text-foreground" href="/design-system">Design System</a>
          <a className="hover:text-foreground" href="/projects">Projects</a>
          <a className="hover:text-foreground" href="/ide">IDE</a>
          <a className="hover:text-foreground" href="https://ogentic-app-platform.amplify.app/">App Platform</a>
        </nav>
        <Button asChild variant="outline" className="hidden sm:inline-flex">
          <a href="/#graph">Graph preview <IconArrowUpRight aria-hidden="true" /></a>
        </Button>
      </Container>
    </header>
  );
}
