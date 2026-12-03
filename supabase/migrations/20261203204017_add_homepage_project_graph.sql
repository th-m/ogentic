begin;

create table public.ogentic_graph_repositories (
  github_id bigint primary key check (github_id > 0),
  owner text not null check (owner ~ '^[A-Za-z0-9][A-Za-z0-9-]*$'),
  name text not null check (name ~ '^[A-Za-z0-9_.-]+$' and name not in ('.', '..')),
  default_branch text not null check (btrim(default_branch) <> '')
);

create table public.ogentic_graph_projects (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  repository_id bigint not null references public.ogentic_graph_repositories (github_id),
  published_at timestamptz,
  unique (slug, repository_id)
);

create index ogentic_graph_projects_repository_idx on public.ogentic_graph_projects (repository_id);

create table public.ogentic_graph_nodes (
  project_slug text not null references public.ogentic_graph_projects (slug) on delete cascade,
  node_key text not null check (node_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  kind text not null check (btrim(kind) <> ''),
  name text not null check (btrim(name) <> ''),
  summary text not null check (btrim(summary) <> ''),
  facts jsonb not null default '{}'::jsonb check (
    jsonb_typeof(facts) = 'object'
    and not jsonb_path_exists(facts, '$.* ? (@.type() != "string")')
  ),
  primary key (project_slug, node_key)
);

create table public.ogentic_graph_node_sources (
  project_slug text not null,
  node_key text not null,
  source_key text not null check (source_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  repository_id bigint not null,
  label text not null check (btrim(label) <> ''),
  role text not null check (role in ('implementation', 'infrastructure')),
  path text not null check (
    btrim(path) <> ''
    and path !~ '(^/|//|(^|/)[.]{1,2}(/|$)|[[:cntrl:]])'
    and right(path, 1) <> '/'
    and strpos(path, chr(92)) = 0
  ),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  line_start integer,
  line_end integer,
  primary key (project_slug, node_key, source_key),
  foreign key (project_slug, node_key)
    references public.ogentic_graph_nodes (project_slug, node_key) on delete cascade,
  foreign key (project_slug, repository_id)
    references public.ogentic_graph_projects (slug, repository_id) on delete cascade,
  check (
    (line_start is null and line_end is null)
    or (line_start is not null and line_end is not null and line_start > 0 and line_end >= line_start)
  )
);

create index ogentic_graph_node_sources_repository_idx
  on public.ogentic_graph_node_sources (project_slug, repository_id);

alter table public.ogentic_graph_repositories enable row level security;
alter table public.ogentic_graph_projects enable row level security;
alter table public.ogentic_graph_nodes enable row level security;
alter table public.ogentic_graph_node_sources enable row level security;

revoke all on public.ogentic_graph_repositories, public.ogentic_graph_projects,
  public.ogentic_graph_nodes, public.ogentic_graph_node_sources from public, anon, authenticated;
grant select on public.ogentic_graph_repositories, public.ogentic_graph_projects,
  public.ogentic_graph_nodes, public.ogentic_graph_node_sources to anon, authenticated;

create policy "Visitors can read the published Ogentic graph project"
  on public.ogentic_graph_projects for select to anon, authenticated
  using (slug = 'ogentic-homepage' and published_at <= now());

-- The project policy also filters these subqueries to the published demo.
create policy "Visitors can read the published graph repository"
  on public.ogentic_graph_repositories for select to anon, authenticated
  using (exists (
    select 1 from public.ogentic_graph_projects project
    where project.repository_id = ogentic_graph_repositories.github_id
  ));

create policy "Visitors can read published graph nodes"
  on public.ogentic_graph_nodes for select to anon, authenticated
  using (exists (
    select 1 from public.ogentic_graph_projects project
    where project.slug = ogentic_graph_nodes.project_slug
  ));

create policy "Visitors can read published graph source references"
  on public.ogentic_graph_node_sources for select to anon, authenticated
  using (exists (
    select 1 from public.ogentic_graph_projects project
    where project.slug = ogentic_graph_node_sources.project_slug
  ));

insert into public.ogentic_graph_repositories (github_id, owner, name, default_branch)
values (1481789073, 'th-m', 'ogentic', 'main')
on conflict (github_id) do nothing;

insert into public.ogentic_graph_projects (slug, repository_id, published_at)
values ('ogentic-homepage', 1481789073, now())
on conflict (slug) do nothing;

insert into public.ogentic_graph_nodes (project_slug, node_key, kind, name, summary, facts)
values
  ('ogentic-homepage', 'homepage', 'Frontend', 'Ogentic homepage',
    'The Next.js homepage renders the application overview and calls the server-side reader for published content.',
    '{"Framework":"Next.js","Route":"/"}'),
  ('ogentic-homepage', 'data-reader', 'Backend', 'Homepage data reader',
    'The server-side reader loads published homepage copy, metrics, and testimonials through the Supabase Data API.',
    '{"Runtime":"Next.js server","Integration":"Supabase Data API"}'),
  ('ogentic-homepage', 'database-schema', 'Database', 'Homepage database schema',
    'The Supabase migration defines the Postgres tables that store the homepage content and sets the published-read access rules.',
    '{"Engine":"PostgreSQL","Provider":"Supabase"}')
on conflict (project_slug, node_key) do nothing;

-- The app relocation commit preceded this migration. These paths and lines were verified on GitHub at that commit.
insert into public.ogentic_graph_node_sources (
  project_slug, node_key, source_key, repository_id, label, role, path, commit_sha, line_start, line_end
)
select 'ogentic-homepage', node_key, source_key, 1481789073, label, role, path,
  'ed02b2ccb42a527015decc5537862f15e6d9f4ea', line_start, line_end
from (values
  ('homepage', 'homepage-route', 'Next.js homepage route', 'implementation',
    'apps/ogentic/web/app/(marketing)/page.tsx', 20, 33),
  ('data-reader', 'homepage-reader', 'Server-side homepage reader', 'implementation',
    'apps/ogentic/web/lib/homepage.ts', 47, 64),
  ('database-schema', 'homepage-migration', 'Supabase schema migration', 'infrastructure',
    'supabase/migrations/20261202225755_ogentic_homepage.sql', 3, 13)
) as sources (node_key, source_key, label, role, path, line_start, line_end)
on conflict (project_slug, node_key, source_key) do nothing;

commit;
