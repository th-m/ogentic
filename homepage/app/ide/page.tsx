import type { Metadata } from "next";
import { Container } from "@/components/container";
import { Brand } from "@/components/navbar";
import { LocalIde } from "./local-ide";

export const metadata: Metadata = {
  title: "CloudFormation IDE | Ogentic",
  description: "Edit and validate AWS CloudFormation templates in Ogentic's local browser workbench.",
};

export default function IdePage() {
  return (
    <>
      <header className="border-b">
        <Container className="flex min-h-16 flex-wrap items-center justify-between gap-4 py-3">
          <Brand />
          <a href="/design-system" className="text-sm font-medium text-muted-foreground hover:text-foreground">Design System</a>
        </Container>
      </header>
      <main>
        <Container className="py-10 md:py-14">
          <div className="mb-7 max-w-2xl">
            <h1 className="font-display text-4xl font-bold tracking-tight md:text-5xl">CloudFormation IDE</h1>
            <p className="mt-3 text-base leading-relaxed text-muted-foreground">
              Edit AWS templates with suggestions and diagnostics, then validate them from the integrated terminal.
            </p>
          </div>
          <LocalIde enabled={process.env.NODE_ENV === "development"} />
        </Container>
      </main>
    </>
  );
}
