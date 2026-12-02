import { readDemo } from "@/lib/homepage";
import { Container } from "./container";
import { Brand } from "./navbar";

export async function Footer() {
  const demo = await readDemo();
  return (
    <footer className="relative border-t bg-card">
      <Container className="flex flex-wrap items-center justify-between gap-6 py-8">
        <Brand />
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-3 text-sm text-muted-foreground">
          <a className="hover:text-foreground" href="/#graph">Environment graph</a>
          {demo && <a className="hover:text-foreground" href="/?demo=1#local-preview">Preview demo content</a>}
        </nav>
      </Container>
    </footer>
  );
}
