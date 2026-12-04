-- name: ReadHomepageContent :one
select page_key, headline, product_summary, audience_summary, cta_label, cta_url, published_at
from public.homepage_content
where page_key = $1;
