begin;

create table public.homepage_content (
  page_key text primary key default 'home' check (page_key = 'home'),
  headline text not null check (btrim(headline) <> ''),
  product_summary text not null check (btrim(product_summary) <> ''),
  audience_summary text not null check (btrim(audience_summary) <> ''),
  cta_label text check (btrim(cta_label) <> ''),
  cta_url text check (btrim(cta_url) <> ''),
  published_at timestamptz,
  check ((cta_label is null) = (cta_url is null))
);

create table public.homepage_metrics (
  slug text primary key,
  customer_count integer not null check (customer_count >= 0),
  measured_on date,
  is_demo boolean not null default false,
  published_at timestamptz,
  check (is_demo or measured_on is not null),
  check (not is_demo or published_at is null)
);

create table public.homepage_testimonials (
  slug text primary key,
  quote text not null check (btrim(quote) <> ''),
  attribution text not null check (btrim(attribution) <> ''),
  display_order integer not null check (display_order > 0),
  is_demo boolean not null default false,
  published_at timestamptz,
  check (not is_demo or published_at is null)
);

alter table public.homepage_content enable row level security;
alter table public.homepage_metrics enable row level security;
alter table public.homepage_testimonials enable row level security;

revoke all on public.homepage_content, public.homepage_metrics,
  public.homepage_testimonials from public, anon, authenticated;

grant select on public.homepage_content, public.homepage_metrics,
  public.homepage_testimonials to anon, authenticated;

create policy "Visitors can read published homepage copy"
  on public.homepage_content for select to anon, authenticated
  using (published_at <= now());

create policy "Visitors can read published customer counts"
  on public.homepage_metrics for select to anon, authenticated
  using (not is_demo and published_at <= now());

create policy "Visitors can read published testimonials"
  on public.homepage_testimonials for select to anon, authenticated
  using (not is_demo and published_at <= now());

insert into public.homepage_content (headline, product_summary, audience_summary)
values (
  'See how your app fits together',
  'Ogentic maps apps, environments, and infrastructure in an interactive graph. Explore what is deployed and sketch changes in a shared draft.',
  'For platform engineers and application teams that need a shared view of how their apps and infrastructure connect.'
);

commit;
