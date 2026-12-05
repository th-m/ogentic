import { Link } from "@tanstack/react-router";
import { Container } from "./container";
import { Brand } from "./navbar";

export function Footer({ demoAvailable }: { demoAvailable: boolean }) {
  return (
    <footer className="relative border-t bg-card">
      <Container className="flex flex-wrap items-center justify-between gap-6 py-8">
        <Brand />
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-3 text-sm text-muted-foreground">
          <Link className="hover:text-foreground" to="/" hash="graph">Environment graph</Link>
          {demoAvailable && (
            <Link className="hover:text-foreground" to="/" search={{ demo: 1 }} hash="local-preview">Preview demo content</Link>
          )}
        </nav>
      </Container>
    </footer>
  );
}
