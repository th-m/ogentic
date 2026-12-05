import { Effect } from "effect";
import { AipError, runAipEffect, type PublishedPage } from "@contracts/domains/projects/aip";
import type { VerifiedEntity } from "@contracts/domains/projects/api-components";
import {
  decodePublishedPage,
  type HomepageContentCompatibilityVersion,
  type HomepagePageConfiguration,
  type HomepagePageConfigurationCompatibilityVersion,
  type HomepageReadResultCompatibilityVersion,
  type PublishedPage as PublishedPageResource,
  type PublishedPageCompatibilityVersion,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";
import { publishedHomepagePageConfiguration } from "@/src/platform/published-platform";
import { homepageResourceName } from "@/src/platform/verified-configurations";
import { respondAip } from "@/src/server/aip.server";
import { readDemo, readPublishedHomepage, type HomepageDemo } from "./homepage";

type PageConfiguration = VerifiedEntity<HomepagePageConfiguration, HomepagePageConfigurationCompatibilityVersion,
  "94083c54161e966425f3a3d573d116d36e45004d0e7b2fbf3926c97ee1d30976">;
type VerifiedPage = VerifiedEntity<PublishedPageResource, PublishedPageCompatibilityVersion,
  "a7eeb2cca9b55a740e2affd31bd5cb15251e5915c5d1c3990e149f4ee6ca4941">;
type VerifiedPageReadResult = VerifiedEntity<VerifiedPage, HomepageReadResultCompatibilityVersion,
  "d0bddf2342342b2a69796737aff70aa3a459ba09481e35ff30c1217818cd9f8b">;
type ApiPublishedPage = VerifiedEntity<VerifiedPageReadResult, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;

export type HomepageView = Omit<PublishedPageResource, "name" | "content"> & {
  content?: PublishedPageResource["content"];
  demoAvailable: boolean;
  demo: HomepageDemo | null;
};

const homepagePageConfiguration = Effect.try({
  try: (): PageConfiguration => publishedHomepagePageConfiguration(),
  catch: () => new AipError({
    code: "UNAVAILABLE", reason: "HOMEPAGE_PROVIDER_UNAVAILABLE", message: "Homepage data is temporarily unavailable.",
  }),
});

const projectHomepage = Effect.gen(function* () {
  const { page: name } = yield* homepagePageConfiguration;
  const snapshot = yield* readPublishedHomepage();
  const published = yield* Effect.try({
    try: (): ApiPublishedPage | null => snapshot.content ? decodePublishedPage({
      ...snapshot,
      name,
      testimonials: [...snapshot.testimonials].sort((left, right) => left.position - right.position),
    }) : null,
    catch: () => new AipError({
      code: "INTERNAL", reason: "INVALID_HOMEPAGE_RESPONSE", message: "Homepage data is temporarily unavailable.",
    }),
  });
  return { snapshot, published };
});

function serializePublishedPage(page: ApiPublishedPage): PublishedPage {
  return {
    name: homepageResourceName,
    content: page.content,
    ...(page.metric && { metric: page.metric }),
    testimonials: page.testimonials.map(({ testimonial }) => testimonial),
  };
}

function pageNotFound() {
  return new AipError({ code: "NOT_FOUND", reason: "PAGE_NOT_FOUND", message: "Page not found." });
}

export function getPage(page: string): Effect.Effect<PublishedPage, AipError> {
  if (`pages/${page}` !== homepageResourceName) return Effect.fail(pageNotFound());
  return Effect.gen(function* () {
    const { published } = yield* projectHomepage;
    if (!published) return yield* pageNotFound();
    return serializePublishedPage(published);
  });
}

export async function readHomepage(includeDemo: boolean, signal?: AbortSignal): Promise<HomepageView> {
  const [{ snapshot, published }, demo] = await Promise.all([runAipEffect(projectHomepage, signal), readDemo()]);
  const { content, metric, testimonials } = published ?? snapshot;
  return {
    ...(content && { content }),
    ...(metric && { metric }),
    testimonials,
    demoAvailable: demo !== null,
    demo: includeDemo ? demo : null,
  };
}

export function homepageResponse(request: Request, page: string) {
  return respondAip(request, getPage(page), "no-store");
}
