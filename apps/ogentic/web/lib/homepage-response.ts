import type { VerifiedEntity } from "@contracts/domains/projects/api-components";
import type {
  HomepageContent,
  HomepageContentCompatibilityVersion,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";
import { readHomepage } from "./homepage";

type ApiHomepageContent = VerifiedEntity<HomepageContent, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;

function serializeContent(content: ApiHomepageContent | null) {
  return content && {
    headline: content.headline,
    product_summary: content.productSummary,
    audience_summary: content.audienceSummary,
    cta_label: content.ctaLabel ?? null,
    cta_url: content.ctaUrl ?? null,
  };
}

export async function homepageResponse(request: Request) {
  try {
    const preview = new URL(request.url).searchParams.get("demo") === "1";
    const homepage = await readHomepage(preview);
    return Response.json({ ...homepage, content: serializeContent(homepage.content) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Homepage data is temporarily unavailable." }, { status: 502 });
  }
}
