import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cache } from "react";
import { Effect } from "effect";
import { AipError, isRecord, runAipEffect } from "@contracts/domains/projects/aip";
import type { VerifiedEntity } from "@contracts/domains/projects/api-components";
import { postgrestResponseProfile } from "@contracts/domains/projects/supabase/spec";
import { appSpec, homepageTables } from "@/app-spec";
import { publishedHomepageReaderConfiguration } from "@/src/platform/published-adapters.server";
import {
  decodeHomepageContent,
  decodeHomepageMetric,
  decodeHomepageReadResult,
  decodeHomepageTestimonial,
  homepageContentPostgres,
  type HomepageContent,
  type HomepageContentCompatibilityVersion,
  type HomepageDataReaderConfiguration,
  type HomepageDataReaderConfigurationCompatibilityVersion,
  type HomepageReadResult,
  type HomepageReadResultCompatibilityVersion,
  type HomepageTestimonial,
} from "../../../../ontology/projects/ogentic-homepage/generated/types.ts";
import type { ReadHomepageContentRow } from "../../../../ontology/projects/ogentic-homepage/sqlc/queries_sql.ts";

type StoredHomepageContent = VerifiedEntity<HomepageContent, HomepageContentCompatibilityVersion,
  "b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5">;
type ReaderConfiguration = VerifiedEntity<HomepageDataReaderConfiguration, HomepageDataReaderConfigurationCompatibilityVersion,
  "061ef52123ff07d845074bc465c98bf8525451739851edb201859d98f77b40c1">;
type ReadResult = VerifiedEntity<HomepageReadResult, HomepageReadResultCompatibilityVersion,
  "d0bddf2342342b2a69796737aff70aa3a459ba09481e35ff30c1217818cd9f8b">;

const homepageColumns = {
  pageKey: homepageContentPostgres.columns.pageKey,
  headline: homepageContentPostgres.columns.headline,
  productSummary: homepageContentPostgres.columns.productSummary,
  audienceSummary: homepageContentPostgres.columns.audienceSummary,
  ctaLabel: homepageContentPostgres.columns.ctaLabel,
  ctaUrl: homepageContentPostgres.columns.ctaUrl,
  publishedAt: homepageContentPostgres.columns.publishedAt,
} satisfies Record<keyof ReadHomepageContentRow, string>;

export type Testimonial = HomepageTestimonial;
export type HomepageDemo = { customer_count: number; testimonials: Testimonial[] };

function unavailableHomepage() {
  return new AipError({ code: "UNAVAILABLE", reason: "HOMEPAGE_PROVIDER_UNAVAILABLE", message: "Homepage data is temporarily unavailable." });
}

function invalidHomepageResponse() {
  return new AipError({ code: "INTERNAL", reason: "INVALID_HOMEPAGE_RESPONSE", message: "Homepage data is temporarily unavailable." });
}

const homepageReaderConfiguration = Effect.try({
  try: (): ReaderConfiguration => publishedHomepageReaderConfiguration(),
  catch: unavailableHomepage,
});

function decodePostgrestRows<Row>(input: unknown, decodeRow: (input: unknown) => Row): Row[] {
  if (!Array.isArray(input)) throw new TypeError("Expected a PostgREST row array");
  return input.map(decodeRow);
}

function readTableEffect<Row>(
  configuration: ReaderConfiguration,
  table: string,
  filters: Record<string, string>,
  decodeRow: (input: unknown) => Row,
  schema?: string,
) {
  return Effect.tryPromise({
    try: async (signal) => {
      const { OGENTIC_HOMEPAGE_SUPABASE_URL, OGENTIC_HOMEPAGE_SUPABASE_PUBLISHABLE_KEY } = process.env;
      const binding = appSpec.apis.find((api) => api.id === configuration.dataApiId)?.tables.find((item) => item.tableId === table);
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
      try {
        return decodePostgrestRows(await response.json(), decodeRow);
      } catch {
        throw invalidHomepageResponse();
      }
    },
    catch: (cause) => cause instanceof AipError ? cause : unavailableHomepage(),
  }).pipe(Effect.timeoutFail({
    duration: configuration.readTimeoutMs,
    onTimeout: () => new AipError({ code: "DEADLINE_EXCEEDED", reason: "HOMEPAGE_TIMEOUT", message: "The homepage request timed out." }),
  }));
}

export async function readTable<Row>(table: string, filters: Record<string, string>, schema?: string, signal?: AbortSignal): Promise<Row[]> {
  return runAipEffect(homepageReaderConfiguration.pipe(Effect.flatMap((configuration) =>
    readTableEffect(configuration, table, filters, (row) => row as Row, schema))), signal);
}

function decodePostgrestHomepageContent(row: unknown): StoredHomepageContent {
  if (!isRecord(row)) throw new TypeError("Invalid homepage row");
  return decodeHomepageContent(Object.fromEntries(Object.entries(homepageColumns).flatMap(([key, column]) => {
    const value = row[column];
    return value === null || value === undefined ? [] : [[key, value]];
  })));
}

function readHomepageContent(configuration: ReaderConfiguration) {
  return readTableEffect(configuration, homepageContentPostgres.table, {
    select: Object.values(homepageColumns).join(","),
    [homepageColumns.pageKey]: `eq.${configuration.pageKey}`,
  }, decodePostgrestHomepageContent, homepageContentPostgres.schema);
}

export const readDemo = cache(async (): Promise<HomepageDemo | null> => {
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
  return Effect.gen(function* () {
    const configuration = yield* homepageReaderConfiguration;
    const { content: [content], metrics: [metric], testimonials } = yield* Effect.all({
      content: readHomepageContent(configuration),
      metrics: readTableEffect(configuration, homepageTables.metrics, {
        select: "customer_count,measured_on",
        is_demo: "eq.false",
        order: "measured_on.desc,slug.asc",
        limit: "1",
      }, decodeHomepageMetric),
      testimonials: readTableEffect(configuration, homepageTables.testimonials, {
        select: "quote,attribution",
        is_demo: "eq.false",
        order: "display_order.asc,slug.asc",
      }, decodeHomepageTestimonial),
    }, { concurrency: 3 });
    return yield* Effect.try({
      try: (): ReadResult => {
        if (metric && metric.customer_count < 0) throw new TypeError("Invalid published metric");
        return decodeHomepageReadResult({
          ...(content && { content: {
            headline: content.headline,
            productSummary: content.productSummary,
            audienceSummary: content.audienceSummary,
            ...(content.ctaLabel !== undefined && { ctaLabel: content.ctaLabel }),
            ...(content.ctaUrl !== undefined && { ctaUrl: content.ctaUrl }),
          } }),
          ...(metric && { metric: { customerCount: metric.customer_count, measuredOn: metric.measured_on } }),
          testimonials: testimonials.map((testimonial, position) => ({ position, testimonial })),
        });
      },
      catch: invalidHomepageResponse,
    });
  });
}
