import { IconArrowDown, IconArrowUpRight } from "@tabler/icons-react";
import { resolveAppSpec, type VerifiedEntity } from "@contracts/domains/projects/api-components";
import type { HomepageGraph } from "@contracts/domains/projects/graph";
import { HomepageGraphPreview } from "@features/projects/inspect-graph/homepage-graph";
import { appSpec } from "@/app-spec";
import type {
  HomepageContent,
  HomepageContentCompatibilityVersion,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";
import { Container } from "./container";
import { GradientDivider } from "./gradient-divider";
import { Heading } from "./heading";
import { Subheading } from "./subheading";
import { Button } from "./ui/button";

const homepageSpec = resolveAppSpec(appSpec);
type HeroContent = VerifiedEntity<HomepageContent, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;

export function Hero({ content, unavailable, graph }: {
  content: HeroContent | null;
  unavailable: boolean;
  graph: HomepageGraph | null;
}) {
  const url = content?.ctaUrl ? URL.parse(content.ctaUrl, "https://ogentic.invalid") : null;
  const safeCta = url && (url.protocol === "https:" || url.protocol === "http:");
  const cta = content?.ctaLabel && content.ctaUrl && safeCta ? { href: content.ctaUrl, label: content.ctaLabel } : {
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
              <Subheading className="mt-5 max-w-xl leading-relaxed">{content.productSummary}</Subheading>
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
