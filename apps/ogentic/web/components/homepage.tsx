import { Link } from "@tanstack/react-router";
import type { VerifiedEntity } from "@contracts/domains/projects/api-components";
import type { HomepageGraph } from "@contracts/domains/projects/graph";
import { Container } from "@/components/container";
import { Features } from "@/components/features";
import { Heading } from "@/components/heading";
import { Hero } from "@/components/hero";
import type { readHomepage, Testimonial } from "@/lib/homepage";
import type {
  HomepageContent,
  HomepageContentCompatibilityVersion,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";

type MarketingHomepageContent = VerifiedEntity<HomepageContent, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;

function Quotes({ testimonials }: { testimonials: Testimonial[] }) {
  return (
    <div className="mt-7 grid gap-4 lg:grid-cols-3">
      {testimonials.map(({ quote, attribution }, index) => (
        <figure key={index} className="rounded-xl border bg-card p-5">
          <blockquote className="leading-relaxed">“{quote}”</blockquote>
          <figcaption className="mt-4 text-sm text-muted-foreground">— {attribution}</figcaption>
        </figure>
      ))}
    </div>
  );
}

export function Homepage({ homepage, graph }: {
  homepage: Awaited<ReturnType<typeof readHomepage>> | null;
  graph: HomepageGraph | null;
}) {
  const published: MarketingHomepageContent | null = homepage?.content ?? null;
  const metric = homepage?.metric;
  const testimonials = homepage?.testimonials ?? [];
  const demo = homepage?.demo;

  return (
    <>
      <Hero content={published} unavailable={!homepage} graph={graph} />
      <Features audience={published?.audienceSummary} />
      {(metric || testimonials.length > 0) && (
        <section id="customers" aria-label="Customer stories" className="border-t py-12 md:py-16">
          <Container>
            <Heading className="lg:text-5xl">{testimonials.length ? "What teams are saying" : "Teams using Ogentic"}</Heading>
            {metric && (
              <p className="mt-4 text-muted-foreground">
                <strong className="text-primary">{new Intl.NumberFormat("en-US").format(metric.customer_count)}</strong>{" "}
                {metric.customer_count === 1 ? "customer" : "customers"}{" "}
                as of <time dateTime={metric.measured_on}>{new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(metric.measured_on))}</time>
              </p>
            )}
            {testimonials.length > 0 && <Quotes testimonials={testimonials} />}
          </Container>
        </section>
      )}
      {demo && (
        <section id="local-preview" aria-label="Local demo" className="scroll-mt-6 border-t bg-secondary/55 py-12 md:py-16">
          <Container>
            <p className="mb-3 font-mono text-xs tracking-widest text-primary uppercase">Local demo</p>
            <Heading className="lg:text-5xl">Example customer stories</Heading>
            <p className="mt-4 text-muted-foreground">{demo.customer_count} fictional customer profiles.</p>
            <Quotes testimonials={demo.testimonials} />
            <Link className="mt-6 inline-block text-sm text-primary hover:underline" to="/">Return to the live preview</Link>
          </Container>
        </section>
      )}
    </>
  );
}
