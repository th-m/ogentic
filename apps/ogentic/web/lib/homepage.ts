import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cache } from "react";
import { Effect } from "effect";
import { AipError, isRecord, runAipEffect } from "@contracts/domains/projects/aip";
import type { VerifiedEntity } from "@contracts/domains/projects/api-components";
import { postgrestResponseProfile } from "@contracts/domains/projects/supabase/spec";
import { appSpec, homepageTables } from "@/app-spec";
import {
  decodeHomepageContent,
  decodeHomepageMetric,
  decodeHomepageTestimonial,
  homepageContentPostgres,
  type HomepageContent,
  type HomepageContentCompatibilityVersion,
  type HomepageTestimonial,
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
export type Testimonial = HomepageTestimonial;
type Demo = { customer_count: number; testimonials: Testimonial[] };

function readTableEffect(table: string, filters: Record<string, string>, schema?: string) {
  return Effect.tryPromise({
    try: async (signal) => {
      const { OGENTIC_HOMEPAGE_SUPABASE_URL, OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY } = process.env;
      const binding = appSpec.apis.find((api) => api.id === "homepage-data-api")?.tables.find((item) => item.tableId === table);
      const resource = appSpec.resources.find((item) => item.id === binding?.tableId);
      if (!resource || resource.kind !== "supabase-table" || resource.schema !== (schema ?? "public") ||
        !binding?.operations.includes("select") || !OGENTIC_HOMEPAGE_SUPABASE_URL ||
        !OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")) {
        throw new Error("Homepage Data API is not configured for this table");
      }

      const url = new URL("/rest/v1/" + resource.name, OGENTIC_HOMEPAGE_SUPABASE_URL);
      url.search = new URLSearchParams(filters).toString();
      const response = await fetch(url, {
        cache: "no-store",
        headers: {
          apikey: OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY,
          Accept: postgrestResponseProfile.rows.mediaType,
          ...(schema ? { "Accept-Profile": schema } : {}),
        },
        signal,
      });
      if (!response.ok) throw new Error("PostgREST read failed");
      const rows: unknown = await response.json().catch(() => null);
      if (!Array.isArray(rows)) throw invalidHomepageResponse();
      return rows as unknown[];
    },
    catch: (cause) => cause instanceof AipError ? cause : new AipError({
      code: "UNAVAILABLE", reason: "HOMEPAGE_PROVIDER_UNAVAILABLE", message: "Homepage data is temporarily unavailable.",
    }),
  }).pipe(Effect.timeoutFail({
    duration: "6 seconds",
    onTimeout: () => new AipError({ code: "DEADLINE_EXCEEDED", reason: "HOMEPAGE_TIMEOUT", message: "The homepage request timed out." }),
  }));
}

export async function readTable<Row>(table: string, filters: Record<string, string>, schema?: string, signal?: AbortSignal): Promise<Row[]> {
  return runAipEffect(readTableEffect(table, filters, schema), signal) as Promise<Row[]>;
}

function invalidHomepageResponse() {
  return new AipError({ code: "INTERNAL", reason: "INVALID_HOMEPAGE_RESPONSE", message: "Homepage data is temporarily unavailable." });
}

function readHomepageContent() {
  return readTableEffect(homepageContentPostgres.table, {
    select: Object.values(homepageColumns).join(","),
    [homepageColumns.pageKey]: "eq.home",
  }, homepageContentPostgres.schema).pipe(Effect.flatMap(([row]) => Effect.try({
    try: (): StoredHomepageContent | null => {
      if (row === undefined) return null;
      if (!isRecord(row)) throw new Error("Invalid homepage row");
      return decodeHomepageContent(Object.fromEntries(Object.entries(homepageColumns).flatMap(([key, column]) => {
        const value = row[column];
        return value === null || value === undefined ? [] : [[key, value]];
      })));
    },
    catch: invalidHomepageResponse,
  })));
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

export function readPublishedHomepage() {
  return Effect.all({
    content: readHomepageContent(),
    metric: readTableEffect(homepageTables.metrics, {
      select: "customer_count,measured_on",
      is_demo: "eq.false",
      order: "measured_on.desc,slug.asc",
      limit: "1",
    }).pipe(Effect.flatMap(([metric]) => Effect.try({
      try: (): Metric | null => {
        if (metric === undefined) return null;
        const { customer_count, measured_on } = decodeHomepageMetric(metric);
        if (customer_count < 0 || measured_on === undefined) throw new Error("Invalid published metric");
        return { customer_count, measured_on };
      },
      catch: invalidHomepageResponse,
    }))),
    testimonials: readTableEffect(homepageTables.testimonials, {
      select: "quote,attribution",
      is_demo: "eq.false",
      order: "display_order.asc,slug.asc",
    }).pipe(Effect.flatMap((rows) => Effect.try({
      try: (): Testimonial[] => rows.map((row) => decodeHomepageTestimonial(row)),
      catch: invalidHomepageResponse,
    }))),
  }, { concurrency: 3 });
}

export async function readHomepage(includeDemo: boolean, signal?: AbortSignal) {
  const [published, demo] = await Promise.all([runAipEffect(readPublishedHomepage(), signal), readDemo()]);
  return {
    ...published,
    demoAvailable: demo !== null,
    demo: includeDemo ? demo : null,
  };
}
