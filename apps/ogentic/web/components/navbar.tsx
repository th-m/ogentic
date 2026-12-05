import { IconArrowUpRight, IconTopologyStar3 } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { Container } from "./container";
import { Button } from "./ui/button";

export function Brand() {
  return (
    <Link to="/" className="inline-flex items-center gap-2.5 font-display text-xl font-bold tracking-tight" aria-label="Ogentic home">
      <span className="grid size-8 place-items-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
        <IconTopologyStar3 size={19} stroke={1.75} aria-hidden="true" />
      </span>
      Ogentic
    </Link>
  );
}

export function Navbar() {
  return (
    <header className="border-b bg-background">
      <Container className="flex min-h-17 flex-wrap items-center justify-between gap-x-5 gap-y-2 py-3">
        <Brand />
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-medium text-muted-foreground sm:gap-x-7">
          <Link className="hover:text-foreground" to="/" hash="capabilities">Capabilities</Link>
          <Link className="hover:text-foreground" to="/" hash="audience">Who it’s for</Link>
          <Link className="hover:text-foreground" to="/design-system" reloadDocument>Design System</Link>
          <Link className="hover:text-foreground" to="/projects">Projects</Link>
          <Link className="hover:text-foreground" to="/ide">IDE</Link>
          <a className="hover:text-foreground" href="https://ogentic-app-platform.amplify.app/">App Platform</a>
        </nav>
        <Button asChild variant="outline" className="hidden sm:inline-flex">
          <Link to="/" hash="graph">Graph preview <IconArrowUpRight aria-hidden="true" /></Link>
        </Button>
      </Container>
    </header>
  );
}
