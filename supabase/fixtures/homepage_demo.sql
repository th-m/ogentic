-- Local preview data. All profiles and quotes are fictional.

begin;

insert into public.homepage_testimonials (slug, quote, attribution, display_order, is_demo)
values
  (
    'demo-platform-engineer',
    'I can point a new engineer to one graph and walk them through what is deployed in each environment.',
    'Platform engineer at a growing SaaS company',
    1,
    true
  ),
  (
    'demo-application-lead',
    'We can sketch how a new service fits into the app and review it together before touching a live environment.',
    'Application lead on a product team',
    2,
    true
  ),
  (
    'demo-technical-founder',
    'When someone asks how our app is wired, I have a map we can explore together.',
    'Technical founder at an early-stage startup',
    3,
    true
  )
on conflict (slug) do nothing;

insert into public.homepage_metrics (slug, customer_count, is_demo)
select 'demo-customer-count', count(*)::integer, true
from public.homepage_testimonials
where is_demo and slug in (
  'demo-platform-engineer', 'demo-application-lead', 'demo-technical-founder'
)
on conflict (slug) do update
set customer_count = excluded.customer_count
where homepage_metrics.is_demo;

commit;
