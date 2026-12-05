import { Link } from "@tanstack/react-router";
import { resolveAppSpec, type VerifiedEntity } from "@contracts/domains/projects/api-components";
import type { HomepageGraph } from "@contracts/domains/projects/graph";
import { ApiConnections } from "@features/projects/inspect-graph/api-connections";
import { HomepageGraphPreview } from "@features/projects/inspect-graph/homepage-graph";
import { SupabaseResources } from "@features/projects/inspect-graph/supabase-resources";
import { appSpec } from "@/app-spec";
import { Container } from "@/components/container";
import { Features } from "@/components/features";
import { Footer } from "@/components/footer";
import { Heading } from "@/components/heading";
import { Hero } from "@/components/hero";
import { Navbar } from "@/components/navbar";
import type { Testimonial } from "@/lib/homepage";
import type { HomepageView } from "@/lib/homepage-response";
import { renderPublishedRoute } from "@/src/platform/render-published-route";
import type {
  HomepageContentCompatibilityVersion,
  PublishedPageCompatibilityVersion,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";

type MarketingPage = VerifiedEntity<HomepageView, PublishedPageCompatibilityVersion,
  "a7eeb2cca9b55a740e2affd31bd5cb15251e5915c5d1c3990e149f4ee6ca4941">;
type MarketingHomepage = VerifiedEntity<MarketingPage, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;
const homepageSpec = resolveAppSpec(appSpec);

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

export function Homepage({ homepage, graph, demoAvailable }: {
  homepage: MarketingHomepage | null;
  graph: HomepageGraph | null;
  demoAvailable: boolean;
}) {
  const published = homepage?.content ?? null;
  const metric = homepage?.metric;
  const testimonials = homepage?.testimonials.map(({ testimonial }) => testimonial) ?? [];
  const demo = homepage?.demo;

  return renderPublishedRoute("/", {
    "homepage-page": ({ slot }) => <>{slot("header")}<main>{slot("content")}</main>{slot("footer")}</>,
    navbar: () => <Navbar />,
    "homepage-hero": ({ slot }) => <Hero content={published} unavailable={!homepage} graph={slot("graph")} />,
    "homepage-graph": ({ slot }) => <HomepageGraphPreview graph={graph} renderConnections={(headingAs) => {
      const panels = <>{slot("api", { headingAs })}{slot("resources", { headingAs })}</>;
      if (headingAs === "h3") return panels;
      return homepageSpec.apis.length > 0 || homepageSpec.supabaseResources.length > 0
        ? <div className="mt-4 space-y-4">{panels}</div>
        : null;
    }} />,
    "api-connections": ({ context }) => <ApiConnections apis={homepageSpec.apis} headingAs={context.headingAs} />,
    "supabase-resources": ({ context }) => <SupabaseResources resources={homepageSpec.supabaseResources} headingAs={context.headingAs} />,
    "homepage-features": () => <Features audience={published?.audienceSummary} />,
    "homepage-stories": () => (metric || testimonials.length > 0) && (
        <section id="customers" aria-label="Customer stories" className="border-t py-12 md:py-16">
          <Container>
            <Heading className="lg:text-5xl">{testimonials.length ? "What teams are saying" : "Teams using Ogentic"}</Heading>
            {metric && (
              <p className="mt-4 text-muted-foreground">
                <strong className="text-primary">{new Intl.NumberFormat("en-US").format(metric.customerCount)}</strong>{" "}
                {metric.customerCount === 1 ? "customer" : "customers"}{" "}
                as of <time dateTime={metric.measuredOn}>{new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(metric.measuredOn))}</time>
              </p>
            )}
            {testimonials.length > 0 && <Quotes testimonials={testimonials} />}
          </Container>
        </section>
    ),
    "homepage-demo": () => demo && (
        <section id="local-preview" aria-label="Local demo" className="scroll-mt-6 border-t bg-secondary/55 py-12 md:py-16">
          <Container>
            <p className="mb-3 font-mono text-xs tracking-widest text-primary uppercase">Local demo</p>
            <Heading className="lg:text-5xl">Example customer stories</Heading>
            <p className="mt-4 text-muted-foreground">{demo.customer_count} fictional customer profiles.</p>
            <Quotes testimonials={demo.testimonials} />
            <Link className="mt-6 inline-block text-sm text-primary hover:underline" to="/">Return to the live preview</Link>
          </Container>
        </section>
    ),
    footer: () => <Footer demoAvailable={demoAvailable} />,
  });
}
