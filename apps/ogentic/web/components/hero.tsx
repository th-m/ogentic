import { IconArrowDown, IconArrowUpRight } from "@tabler/icons-react";
import { resolveAppSpec } from "@contracts/domains/projects/api-components";
import type { HomepageGraph } from "@contracts/domains/projects/graph";
import { HomepageGraphPreview } from "@features/projects/inspect-graph/homepage-graph";
import { appSpec } from "@/app-spec";
import type { HomepageCopy } from "@/lib/homepage";
import { Container } from "./container";
import { GradientDivider } from "./gradient-divider";
import { Heading } from "./heading";
import { Subheading } from "./subheading";
import { Button } from "./ui/button";

const homepageSpec = resolveAppSpec(appSpec);

export function Hero({ content, unavailable, graph }: {
  content: HomepageCopy | null;
  unavailable: boolean;
  graph: HomepageGraph | null;
}) {
  const url = content?.cta_url ? URL.parse(content.cta_url, "https://ogentic.invalid") : null;
  const safeCta = url && (url.protocol === "https:" || url.protocol === "http:");
  const cta = content?.cta_label && content.cta_url && safeCta ? { href: content.cta_url, label: content.cta_label } : {
    href: "#graph",
    label: "Explore the graph",
  };

  return (
    <section className="hero-wash relative isolate overflow-hidden pt-14 md:pt-20 lg:pt-24" id="product">
      <Container className="relative z-10">
        <div className="relative max-w-4xl">
          <p className="mb-5 flex items-center gap-2 font-mono text-xs font-medium tracking-[.14em] text-primary uppercase">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" /> Application platform
          </p>
          {content ? (
            <>
              <Heading as="h1" className="hero-headline max-w-[16ch] text-5xl leading-[1.02] text-balance md:text-6xl lg:text-7xl">
                {content.headline}
              </Heading>
              <Subheading className="mt-5 max-w-xl leading-relaxed">{content.product_summary}</Subheading>
            </>
          ) : (
            <Heading as="h1" className="max-w-xl">
              {unavailable ? "The homepage copy couldn’t load." : "The homepage is awaiting publication."}
            </Heading>
          )}
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Button asChild size="lg" className="hero-primary shadow-brand">
              <a href={cta.href}>{cta.label} <IconArrowUpRight aria-hidden="true" /></a>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href="#capabilities">See what it does <IconArrowDown aria-hidden="true" /></a>
            </Button>
          </div>
        </div>
        <HomepageGraphPreview graph={graph} apis={homepageSpec.apis} supabaseResources={homepageSpec.supabaseResources} />
      </Container>
      <GradientDivider />
    </section>
  );
}
