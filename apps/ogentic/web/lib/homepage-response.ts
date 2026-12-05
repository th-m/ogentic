import { Effect } from "effect";
import { AipError, type PublishedPage } from "@contracts/domains/projects/aip";
import type { VerifiedEntity } from "@contracts/domains/projects/api-components";
import type {
  HomepageContent,
  HomepageContentCompatibilityVersion,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";
import { respondAip } from "@/src/server/aip.server";
import { readPublishedHomepage } from "./homepage";

type ApiHomepageContent = VerifiedEntity<HomepageContent, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;

function serializeContent(content: ApiHomepageContent): PublishedPage["content"] {
  return {
    headline: content.headline,
    productSummary: content.productSummary,
    audienceSummary: content.audienceSummary,
    ...(content.ctaLabel !== undefined && { ctaLabel: content.ctaLabel }),
    ...(content.ctaUrl !== undefined && { ctaUrl: content.ctaUrl }),
  };
}

function pageNotFound() {
  return new AipError({ code: "NOT_FOUND", reason: "PAGE_NOT_FOUND", message: "Page not found." });
}

export function getPage(page: string): Effect.Effect<PublishedPage, AipError> {
  if (page !== "home") return Effect.fail(pageNotFound());
  return Effect.gen(function* () {
    const { content, metric, testimonials } = yield* readPublishedHomepage();
    if (!content) return yield* pageNotFound();
    return {
      name: "pages/home",
      content: serializeContent(content),
      ...(metric && { metric: { customerCount: metric.customer_count, measuredOn: metric.measured_on } }),
      testimonials,
    };
  });
}

export function homepageResponse(request: Request, page: string) {
  return respondAip(request, getPage(page), "no-store");
}
