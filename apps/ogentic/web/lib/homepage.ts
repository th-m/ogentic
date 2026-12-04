import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cache } from "react";
import { homepageTables } from "@/app-spec";

export type HomepageCopy = {
  headline: string;
  product_summary: string;
  audience_summary: string;
  cta_label: string | null;
  cta_url: string | null;
};

type Metric = { customer_count: number; measured_on: string };
export type Testimonial = { quote: string; attribution: string };
type Demo = { customer_count: number; testimonials: Testimonial[] };

export async function readTable<Row>(table: string, filters: Record<string, string>): Promise<Row[]> {
  const { OGENTIC_HOMEPAGE_SUPABASE_URL, OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY } = process.env;
  if (!OGENTIC_HOMEPAGE_SUPABASE_URL || !OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")) {
    throw new Error("Configure the Ogentic homepage Supabase URL and publishable key in .env.local");
  }

  const url = new URL("/rest/v1/" + table, OGENTIC_HOMEPAGE_SUPABASE_URL);
  url.search = new URLSearchParams(filters).toString();
  const response = await fetch(url, {
    cache: "no-store",
    headers: { apikey: OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY, Accept: "application/json" },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(table + " returned HTTP " + response.status);
  return response.json();
}

export const readDemo = cache(async (): Promise<Demo | null> => {
  if (process.env.NODE_ENV !== "development") return null;
  try {
    const path = resolve(process.cwd(), ".homepage-demo.local.json");
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Unable to read Ogentic's local demo fixture", error);
    }
    return null;
  }
});

export async function readHomepage(includeDemo: boolean) {
  const [content, metrics, testimonials, demo] = await Promise.all([
    readTable<HomepageCopy>(homepageTables.content, {
      select: "headline,product_summary,audience_summary,cta_label,cta_url",
      page_key: "eq.home",
    }),
    readTable<Metric>(homepageTables.metrics, {
      select: "customer_count,measured_on",
      is_demo: "eq.false",
      order: "measured_on.desc,slug.asc",
      limit: "1",
    }),
    readTable<Testimonial>(homepageTables.testimonials, {
      select: "quote,attribution",
      is_demo: "eq.false",
      order: "display_order.asc,slug.asc",
    }),
    readDemo(),
  ]);

  return {
    content: content[0] ?? null,
    metric: metrics[0] ?? null,
    testimonials,
    demoAvailable: demo !== null,
    demo: includeDemo ? demo : null,
  };
}
