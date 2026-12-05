import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cache } from "react";
import type { VerifiedEntity } from "@contracts/domains/projects/api-components";
import { homepageTables } from "@/app-spec";
import {
  decodeHomepageContent,
  homepageContentPostgres,
  type HomepageContent,
  type HomepageContentCompatibilityVersion,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";
import type { ReadHomepageContentRow } from "../../../../ontology/projects/ogentic-homepage/sqlc/queries_sql.ts";

type StoredHomepageContent = VerifiedEntity<HomepageContent, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;

const homepageColumns = {
  pageKey: homepageContentPostgres.columns.pageKey,
  headline: homepageContentPostgres.columns.headline,
  productSummary: homepageContentPostgres.columns.productSummary,
  audienceSummary: homepageContentPostgres.columns.audienceSummary,
  ctaLabel: homepageContentPostgres.columns.ctaLabel,
  ctaUrl: homepageContentPostgres.columns.ctaUrl,
  publishedAt: homepageContentPostgres.columns.publishedAt,
} satisfies Record<keyof ReadHomepageContentRow, string>;

type Metric = { customer_count: number; measured_on: string };
export type Testimonial = { quote: string; attribution: string };
type Demo = { customer_count: number; testimonials: Testimonial[] };

export async function readTable<Row>(table: string, filters: Record<string, string>, schema?: string): Promise<Row[]> {
  const { OGENTIC_HOMEPAGE_SUPABASE_URL, OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY } = process.env;
  if (!OGENTIC_HOMEPAGE_SUPABASE_URL || !OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")) {
    throw new Error("Configure the Ogentic homepage Supabase URL and publishable key in .env.local");
  }

  const url = new URL("/rest/v1/" + table, OGENTIC_HOMEPAGE_SUPABASE_URL);
  url.search = new URLSearchParams(filters).toString();
  const response = await fetch(url, {
    cache: "no-store",
    headers: {
      apikey: OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY,
      Accept: "application/json",
      ...(schema ? { "Accept-Profile": schema } : {}),
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(table + " returned HTTP " + response.status);
  return response.json();
}

async function readHomepageContent(): Promise<StoredHomepageContent | null> {
  const [row] = await readTable<unknown>(homepageContentPostgres.table, {
    select: Object.values(homepageColumns).join(","),
    [homepageColumns.pageKey]: "eq.home",
  }, homepageContentPostgres.schema);
  if (row === undefined) return null;
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error("Invalid HomepageContent row");
  }

  const record = row as Record<string, unknown>;
  const fields = Object.fromEntries(Object.entries(homepageColumns).flatMap(([key, column]) => {
    const value = record[column];
    return value === null || value === undefined ? [] : [[key, value]];
  }));
  return decodeHomepageContent(fields);
}

export const readDemo = cache(async (): Promise<Demo | null> => {
  if (process.env.NODE_ENV !== "development") return null;
  try {
    const fixture = resolve(import.meta.dirname, "../../../../.homepage-demo.local.json");
    return JSON.parse(await readFile(fixture, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Unable to read Ogentic's local demo fixture", error);
    }
    return null;
  }
});

export async function readHomepage(includeDemo: boolean) {
  const [content, metrics, testimonials, demo] = await Promise.all([
    readHomepageContent(),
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
    content,
    metric: metrics[0] ?? null,
    testimonials,
    demoAvailable: demo !== null,
    demo: includeDemo ? demo : null,
  };
}
