import { Sql } from "postgres";

export const readHomepageContentQuery = `-- name: ReadHomepageContent :one
select page_key, headline, product_summary, audience_summary, cta_label, cta_url, published_at
from public.homepage_content
where page_key = $1`;

export interface ReadHomepageContentArgs {
    pageKey: string;
}

export interface ReadHomepageContentRow {
    pageKey: string;
    headline: string;
    productSummary: string;
    audienceSummary: string;
    ctaLabel: string | null;
    ctaUrl: string | null;
    publishedAt: Date | null;
}

export async function readHomepageContent(sql: Sql, args: ReadHomepageContentArgs): Promise<ReadHomepageContentRow | null> {
    const rows = await sql.unsafe(readHomepageContentQuery, [args.pageKey]).values();
    if (rows.length !== 1) {
        return null;
    }
    const row = rows[0];
    return {
        pageKey: row[0],
        headline: row[1],
        productSummary: row[2],
        audienceSummary: row[3],
        ctaLabel: row[4],
        ctaUrl: row[5],
        publishedAt: row[6]
    };
}

