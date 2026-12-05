begin;

create schema component_graph_private;
revoke all on schema component_graph_private from public, anon, authenticated, service_role,
  ontology_worker, ontology_deployer;

create table component_graph_private.drafts (
  project_id uuid primary key references ontology_private.projects on delete cascade,
  version integer not null default 1 check (version > 0),
  graph jsonb not null check (jsonb_typeof(graph) = 'object' and octet_length(graph::text) <= 1048576),
  updated_at timestamptz not null default now()
);

create table component_graph_private.revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references ontology_private.projects on delete cascade,
  draft_version integer not null check (draft_version > 0),
  verified_by uuid not null,
  base_sha text not null check (base_sha ~ '^[0-9a-f]{40}$'),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  graph jsonb not null check (jsonb_typeof(graph) = 'object'),
  artifacts jsonb not null check (
    jsonb_typeof(artifacts) = 'object'
    and jsonb_typeof(artifacts -> 'graph.json') is not distinct from 'string'
    and jsonb_typeof(artifacts -> 'manifest.json') is not distinct from 'string'
  ),
  report jsonb not null check ((report -> 'verified') is not distinct from 'true'::jsonb),
  created_at timestamptz not null default now(),
  unique (project_id, draft_version, digest, base_sha),
  unique (project_id, id)
);
create index component_graph_revisions_history_idx
  on component_graph_private.revisions (project_id, created_at desc, id);

create table component_graph_private.component_revisions (
  project_id uuid not null references ontology_private.projects on delete cascade,
  type_id text not null check (length(btrim(type_id)) between 1 and 128),
  type_version text not null check (length(btrim(type_version)) between 1 and 128),
  revision_id uuid not null,
  definition jsonb not null check (
    jsonb_typeof(definition) = 'object'
    and (definition -> 'id') is not distinct from to_jsonb(type_id)
    and (definition -> 'version') is not distinct from to_jsonb(type_version)
  ),
  created_at timestamptz not null default now(),
  primary key (project_id, type_id, type_version),
  foreign key (project_id, revision_id) references component_graph_private.revisions (project_id, id)
);
create index component_graph_component_revisions_graph_idx
  on component_graph_private.component_revisions (project_id, revision_id);
create index component_graph_component_revisions_history_idx
  on component_graph_private.component_revisions (project_id, created_at desc, type_id, type_version);

create table component_graph_private.jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references ontology_private.projects on delete cascade,
  draft_version integer not null check (draft_version > 0),
  actor_id uuid not null,
  kind text not null check (kind in ('verify', 'open_pr')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'stale')),
  graph jsonb not null check (jsonb_typeof(graph) = 'object'),
  requested_revision_id uuid,
  revision_id uuid,
  report jsonb,
  error text,
  lease_token uuid,
  lease_until timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 5),
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  pr_number bigint check (pr_number > 0),
  pr_url text,
  head_sha text check (head_sha ~ '^[0-9a-f]{40}$'),
  pr_state text check (pr_state in ('open', 'closed', 'merged')),
  merged_sha text check (merged_sha ~ '^[0-9a-f]{40}$'),
  checks_state text check (checks_state in ('pending', 'success', 'failure')),
  next_pr_poll timestamptz,
  foreign key (project_id, requested_revision_id) references component_graph_private.revisions (project_id, id),
  foreign key (project_id, revision_id) references component_graph_private.revisions (project_id, id),
  unique nulls not distinct (project_id, draft_version, kind, requested_revision_id),
  check ((kind = 'open_pr') = (requested_revision_id is not null)),
  check ((status = 'running') = (lease_token is not null) and (lease_token is null) = (lease_until is null))
);
create index component_graph_jobs_claim_idx
  on component_graph_private.jobs (available_at, created_at, id) where status in ('queued', 'running');
create index component_graph_jobs_history_idx
  on component_graph_private.jobs (project_id, created_at desc, id);
create index component_graph_jobs_requested_revision_idx
  on component_graph_private.jobs (project_id, requested_revision_id) where requested_revision_id is not null;
create index component_graph_jobs_revision_idx
  on component_graph_private.jobs (project_id, revision_id) where revision_id is not null;
create index component_graph_jobs_pr_poll_idx
  on component_graph_private.jobs (next_pr_poll) where pr_number is not null;

create table component_graph_private.releases (
  project_id uuid not null references ontology_private.projects on delete cascade,
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  revision_id uuid not null,
  published_at timestamptz not null default now(),
  primary key (project_id, commit_sha),
  foreign key (project_id, revision_id) references component_graph_private.revisions (project_id, id)
);
create index component_graph_releases_revision_idx on component_graph_private.releases (project_id, revision_id);
create index component_graph_releases_history_idx on component_graph_private.releases (project_id, published_at desc);

alter table component_graph_private.drafts enable row level security;
alter table component_graph_private.revisions enable row level security;
alter table component_graph_private.component_revisions enable row level security;
alter table component_graph_private.jobs enable row level security;
alter table component_graph_private.releases enable row level security;
revoke all on all tables in schema component_graph_private from public, anon, authenticated,
  service_role, ontology_worker, ontology_deployer;

create function component_graph_private.draft_document(d component_graph_private.drafts)
returns jsonb language sql immutable set search_path = ''
return jsonb_build_object('version', coalesce(d.version, 0), 'graph', coalesce(d.graph, '{}'::jsonb),
  'updated_at', d.updated_at);

create function component_graph_private.job_document(j component_graph_private.jobs)
returns jsonb language sql immutable set search_path = ''
return jsonb_build_object('id', j.id, 'kind', j.kind, 'status', j.status,
  'draft_version', j.draft_version, 'revision_id', j.revision_id,
  'report', j.report - 'graph' - 'manifest', 'error', j.error, 'pr_number', j.pr_number, 'pr_url', j.pr_url,
  'pr_state', j.pr_state, 'checks_state', j.checks_state, 'merged_sha', j.merged_sha,
  'created_at', j.created_at, 'updated_at', j.updated_at);

create function component_graph_private.project_overview(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, false);
begin
  return (
    select jsonb_build_object(
      'project', ontology_private.project_document(p),
      'role', member_row.role,
      'draft', component_graph_private.draft_document(d),
      'jobs', coalesce((
        select jsonb_agg(component_graph_private.job_document(j) order by j.created_at desc, j.id)
        from (select * from component_graph_private.jobs where project_id = p.id
          order by created_at desc, id limit 30) j
      ), '[]'::jsonb),
      'revisions', coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'digest', r.digest, 'base_sha', r.base_sha,
          'draft_version', r.draft_version, 'graph', r.graph, 'report', r.report - 'graph' - 'manifest', 'created_at', r.created_at)
          order by r.created_at desc, r.id)
        from (select * from component_graph_private.revisions where project_id = p.id
          order by created_at desc, id limit 30) r
      ), '[]'::jsonb),
      'component_revisions', coalesce((
        select jsonb_agg(jsonb_build_object('id', c.type_id, 'version', c.type_version,
          'revision_id', c.revision_id, 'definition', c.definition, 'created_at', c.created_at)
          order by c.created_at desc, c.type_id, c.type_version)
        from (select * from component_graph_private.component_revisions where project_id = p.id
          order by created_at desc, type_id, type_version limit 50) c
      ), '[]'::jsonb),
      'releases', coalesce((
        select jsonb_agg(to_jsonb(r) - 'project_id' order by r.published_at desc, r.commit_sha)
        from (select * from component_graph_private.releases where project_id = p.id
          order by published_at desc, commit_sha limit 30) r
      ), '[]'::jsonb)
    )
    from ontology_private.projects p
    left join component_graph_private.drafts d on d.project_id = p.id
    where p.id = member_row.project_id
  );
end
$$;

create function component_graph_private.get_job(p_slug text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, false);
  job component_graph_private.jobs;
begin
  select * into job from component_graph_private.jobs
  where project_id = member_row.project_id and id = p_id;
  if not found then
    raise sqlstate 'PT404' using message = 'Component graph job not found.';
  end if;
  return component_graph_private.job_document(job);
end
$$;

create function component_graph_private.save_draft(p_slug text, p_expected_version integer, p_graph jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, true);
  saved component_graph_private.drafts;
begin
  if jsonb_typeof(p_graph) is distinct from 'object' or octet_length(p_graph::text) > 1048576 then
    raise sqlstate 'PT422' using message = 'Supply a graph object of at most 1 MiB.';
  end if;
  if p_expected_version = 0 then
    insert into component_graph_private.drafts (project_id, graph)
    values (member_row.project_id, p_graph)
    on conflict do nothing returning * into saved;
  else
    update component_graph_private.drafts
    set graph = p_graph, version = version + 1, updated_at = now()
    where project_id = member_row.project_id and version = p_expected_version
    returning * into saved;
  end if;
  if saved.project_id is null then
    raise sqlstate 'PT409' using message = 'The component graph draft changed. Reload it before saving.';
  end if;
  return component_graph_private.draft_document(saved);
end
$$;

create function component_graph_private.enqueue(
  p_slug text, p_expected_version integer, p_kind text, p_revision_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, true);
  draft_row component_graph_private.drafts;
  job component_graph_private.jobs;
begin
  if p_kind is null or p_kind not in ('verify', 'open_pr')
    or (p_kind = 'open_pr') <> (p_revision_id is not null) then
    raise sqlstate 'PT422' using message = 'A pull request requires a verified component graph revision.';
  end if;

  select * into draft_row from component_graph_private.drafts
  where project_id = member_row.project_id for share;
  if not found or draft_row.version is distinct from p_expected_version then
    raise sqlstate 'PT409' using message = 'The component graph draft changed. Reload it before continuing.';
  end if;

  if p_kind = 'open_pr' and not exists (
    select 1 from component_graph_private.revisions
    where project_id = member_row.project_id and id = p_revision_id and draft_version = draft_row.version
  ) then
    raise sqlstate 'PT409' using message = 'Verify the current component graph draft before opening a pull request.';
  end if;

  insert into component_graph_private.jobs
    (project_id, draft_version, actor_id, kind, graph, requested_revision_id, revision_id)
  values (member_row.project_id, draft_row.version, member_row.user_id,
    p_kind, draft_row.graph, p_revision_id, p_revision_id)
  on conflict (project_id, draft_version, kind, requested_revision_id) do nothing
  returning * into job;

  if job.id is null then
    select * into job from component_graph_private.jobs
    where project_id = member_row.project_id and draft_version = draft_row.version and kind = p_kind
      and requested_revision_id is not distinct from p_revision_id for update;

    if (job.status in ('failed', 'stale') or (p_kind = 'verify' and job.status = 'succeeded'))
      and job.pr_number is null then
      update component_graph_private.jobs
      set status = 'queued', actor_id = member_row.user_id, attempts = 0, available_at = now(),
        updated_at = now(), report = null, error = null, revision_id = p_revision_id
      where id = job.id returning * into job;
    end if;
  end if;
  return component_graph_private.job_document(job);
end
$$;

create function public.component_graph_project(p_slug text)
returns jsonb language sql stable set search_path = ''
return component_graph_private.project_overview(p_slug);

create function public.component_graph_get_job(p_slug text, p_id uuid)
returns jsonb language sql stable set search_path = ''
return component_graph_private.get_job(p_slug, p_id);

create function public.component_graph_save_draft(p_slug text, p_expected_version integer, p_graph jsonb)
returns jsonb language sql set search_path = ''
return component_graph_private.save_draft(p_slug, p_expected_version, p_graph);

create function public.component_graph_enqueue(
  p_slug text, p_expected_version integer, p_kind text, p_revision_id uuid
)
returns jsonb language sql set search_path = ''
return component_graph_private.enqueue(p_slug, p_expected_version, p_kind, p_revision_id);

create function component_graph_private.job_matches_draft(j component_graph_private.jobs)
returns boolean language sql stable set search_path = ''
return exists (select 1 from component_graph_private.drafts d
    where d.project_id = j.project_id and d.version = j.draft_version)
  and exists (select 1 from ontology_private.members m
    where m.project_id = j.project_id and m.user_id = j.actor_id and m.role in ('editor', 'maintainer'));

create function component_graph_private.claim_job()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  job component_graph_private.jobs;
  project ontology_private.projects;
  revision component_graph_private.revisions;
begin
  loop
    select * into job from component_graph_private.jobs
    where (status = 'queued' and available_at <= now()) or (status = 'running' and lease_until <= now())
    order by available_at, created_at, id limit 1 for update skip locked;
    if not found then
      return null;
    end if;
    if not component_graph_private.job_matches_draft(job) or job.attempts >= 5 then
      update component_graph_private.jobs
      set status = case when job.attempts >= 5 then 'failed' else 'stale' end,
        error = case when job.attempts >= 5 then 'The job ran out of retries.' else 'The draft or editor access changed.' end,
        lease_token = null, lease_until = null, updated_at = now()
      where id = job.id;
      continue;
    end if;
    update component_graph_private.jobs
    set status = 'running', attempts = attempts + 1, lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes', error = null, updated_at = now()
    where id = job.id returning * into job;
    select * into project from ontology_private.projects where id = job.project_id;
    select * into revision from component_graph_private.revisions where id = job.requested_revision_id;
    return jsonb_build_object(
      'id', job.id, 'lease_token', job.lease_token, 'kind', job.kind, 'expected_version', job.draft_version,
      'project_id', project.id, 'project_slug', project.slug, 'graph', coalesce(revision.graph, job.graph),
      'repository', project.repository, 'repository_id', project.repository_id,
      'installation_id', project.installation_id, 'base_branch', project.base_branch,
      'source_path', 'harness/projects/' || project.slug,
      'revision_id', revision.id, 'base_sha', revision.base_sha, 'digest', revision.digest,
      'artifacts', revision.artifacts, 'attempts', job.attempts
    );
  end loop;
end
$$;

create function component_graph_private.job_is_current(p_job_id uuid, p_lease_token uuid)
returns boolean language sql stable security definer set search_path = ''
return exists (
  select 1 from component_graph_private.jobs j where j.id = p_job_id and j.lease_token = p_lease_token
    and j.status = 'running' and j.lease_until > now() and component_graph_private.job_matches_draft(j)
);

create function component_graph_private.lock_leased_job(p_job_id uuid, p_lease_token uuid)
returns component_graph_private.jobs language plpgsql set search_path = ''
as $$
declare
  job component_graph_private.jobs;
begin
  select * into job from component_graph_private.jobs
  where id = p_job_id and lease_token = p_lease_token and status = 'running' and lease_until > now()
  for update;
  if found then
    perform 1 from component_graph_private.drafts where project_id = job.project_id for share;
    perform 1 from ontology_private.members where project_id = job.project_id and user_id = job.actor_id for share;
  end if;
  return job;
end
$$;

create function component_graph_private.invalid_report(p_report jsonb, p_code text, p_message text)
returns jsonb language sql immutable set search_path = ''
return p_report || jsonb_build_object('verified', false, 'diagnostics',
  case when jsonb_typeof(p_report -> 'diagnostics') = 'array' then p_report -> 'diagnostics' else '[]'::jsonb end
  || jsonb_build_array(jsonb_build_object('severity', 'error', 'code', p_code, 'message', p_message)));

create function component_graph_private.finish_verification(
  p_job_id uuid, p_lease_token uuid, p_base_sha text, p_digest text, p_report jsonb, p_artifacts jsonb
)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  job component_graph_private.jobs := component_graph_private.lock_leased_job(p_job_id, p_lease_token);
  revision uuid;
  final_status text;
  verified_graph jsonb;
  component_types jsonb;
  conflict_name text;
begin
  if job.id is null or job.kind <> 'verify' then
    return 'stale';
  end if;
  if jsonb_typeof(p_report) is distinct from 'object' then
    p_report := component_graph_private.invalid_report('{}'::jsonb, 'INVALID_VERIFICATION_RECEIPT',
      'The worker did not return a verification report.');
  elsif jsonb_typeof(p_report -> 'diagnostics') is distinct from 'array' then
    p_report := p_report || jsonb_build_object('diagnostics', '[]'::jsonb);
  end if;

  if not component_graph_private.job_matches_draft(job) then
    final_status := 'stale';
  elsif (p_report -> 'verified') is distinct from 'true'::jsonb then
    final_status := 'failed';
  elsif p_base_sha is null or p_base_sha !~ '^[0-9a-f]{40}$' or p_digest is null or p_digest !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_report -> 'graph') is distinct from 'object'
    or jsonb_typeof(p_artifacts -> 'graph.json') is distinct from 'string'
    or jsonb_typeof(p_artifacts -> 'manifest.json') is distinct from 'string'
    or p_artifacts - 'graph.json' - 'manifest.json' <> '{}'::jsonb then
    final_status := 'failed';
    p_report := component_graph_private.invalid_report(p_report, 'INVALID_VERIFICATION_RECEIPT',
      'The worker did not return an exact graph and manifest for a repository commit.');
  else
    begin
      verified_graph := (p_artifacts ->> 'graph.json')::jsonb;
    exception when invalid_text_representation then
      verified_graph := null;
    end;
    component_types := coalesce(verified_graph -> 'componentTypes', '[]'::jsonb);
    if verified_graph is distinct from p_report -> 'graph' then
      final_status := 'failed';
      p_report := component_graph_private.invalid_report(p_report, 'INVALID_VERIFICATION_RECEIPT',
        'The verified graph differs from the exported graph artifact.');
    elsif jsonb_typeof(component_types) <> 'array' then
      final_status := 'failed';
      p_report := component_graph_private.invalid_report(p_report, 'INVALID_COMPONENT_TYPES',
        'Component types must be a collection of definitions.');
    elsif exists (
      select 1 from jsonb_array_elements(component_types) as component(definition)
      where jsonb_typeof(definition -> 'id') is distinct from 'string'
        or jsonb_typeof(definition -> 'version') is distinct from 'string'
        or length(btrim(definition ->> 'id')) not between 1 and 128
        or length(btrim(definition ->> 'version')) not between 1 and 128
    ) or exists (
      select 1 from jsonb_array_elements(component_types) as component(definition)
      group by definition ->> 'id', definition ->> 'version' having count(*) > 1
    ) then
      final_status := 'failed';
      p_report := component_graph_private.invalid_report(p_report, 'INVALID_COMPONENT_TYPES',
        'Every component definition needs a unique ID and version within the graph.');
    else
      select (component.definition ->> 'id') || '@' || (component.definition ->> 'version')
      into conflict_name
      from jsonb_array_elements(component_types) as component(definition)
      join component_graph_private.component_revisions c on c.project_id = job.project_id
        and c.type_id = component.definition ->> 'id' and c.type_version = component.definition ->> 'version'
      where c.definition <> component.definition
      order by c.type_id, c.type_version limit 1;
      if found then
        final_status := 'failed';
        p_report := component_graph_private.invalid_report(p_report, 'COMPONENT_TYPE_VERSION_CONFLICT',
          format('Component type %s already has a verified definition. Choose a new version.', conflict_name));
      else
        insert into component_graph_private.revisions
          (project_id, draft_version, verified_by, base_sha, digest, graph, report, artifacts)
        values (job.project_id, job.draft_version, job.actor_id, p_base_sha, p_digest, verified_graph, p_report, p_artifacts)
        on conflict (project_id, draft_version, digest, base_sha) do nothing
        returning id into revision;
        if revision is null then
          select id into revision from component_graph_private.revisions
          where project_id = job.project_id and draft_version = job.draft_version
            and digest = p_digest and base_sha = p_base_sha and graph = verified_graph and artifacts = p_artifacts;
        end if;
        if revision is null then
          final_status := 'failed';
          p_report := component_graph_private.invalid_report(p_report, 'INVALID_VERIFICATION_RECEIPT',
            'This digest already identifies a different graph or artifact bundle.');
        else
          insert into component_graph_private.component_revisions (project_id, type_id, type_version, revision_id, definition)
          select job.project_id, definition ->> 'id', definition ->> 'version', revision, definition
          from jsonb_array_elements(component_types) as component(definition)
          on conflict (project_id, type_id, type_version) do nothing;
          final_status := 'succeeded';
        end if;
      end if;
    end if;
  end if;
  update component_graph_private.jobs
  set status = final_status, revision_id = revision, report = p_report, lease_token = null,
    lease_until = null, updated_at = now()
  where id = job.id;
  return final_status;
end
$$;

create function component_graph_private.finish_pr(
  p_job_id uuid, p_lease_token uuid, p_pr_number bigint, p_pr_url text, p_head_sha text
)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  job component_graph_private.jobs := component_graph_private.lock_leased_job(p_job_id, p_lease_token);
  final_status text;
begin
  if job.id is null or job.kind <> 'open_pr' then
    return 'stale';
  end if;
  if p_pr_number is null or p_pr_number <= 0 or p_pr_url is null
    or p_head_sha is null or p_head_sha !~ '^[0-9a-f]{40}$' then
    raise sqlstate 'PT422' using message = 'The worker did not return a valid pull request receipt.';
  end if;
  final_status := case when component_graph_private.job_matches_draft(job) then 'succeeded' else 'stale' end;
  update component_graph_private.jobs
  set status = final_status, pr_number = p_pr_number, pr_url = p_pr_url, head_sha = p_head_sha,
    pr_state = 'open', checks_state = 'pending', next_pr_poll = now(),
    lease_token = null, lease_until = null, updated_at = now()
  where id = job.id;
  return final_status;
end
$$;

create function component_graph_private.fail_job(p_job_id uuid, p_lease_token uuid, p_message text, p_retryable boolean)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  job component_graph_private.jobs := component_graph_private.lock_leased_job(p_job_id, p_lease_token);
  final_status text;
begin
  if job.id is null then
    return 'stale';
  end if;
  final_status := case
    when not component_graph_private.job_matches_draft(job) then 'stale'
    when p_retryable and job.attempts < 5 then 'queued'
    else 'failed'
  end;
  update component_graph_private.jobs
  set status = final_status, error = left(p_message, 1000), lease_token = null, lease_until = null,
    available_at = now() + job.attempts * interval '15 seconds', updated_at = now()
  where id = job.id;
  return final_status;
end
$$;

create function component_graph_private.tracked_prs()
returns jsonb language sql security definer set search_path = ''
as $$
  with due as (
    select id from component_graph_private.jobs where pr_number is not null and next_pr_poll <= now()
    order by next_pr_poll limit 20 for update skip locked
  ), claimed as (
    update component_graph_private.jobs j set next_pr_poll = now() + interval '2 minutes'
    from due where j.id = due.id returning j.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'repository', p.repository,
    'repository_id', p.repository_id, 'installation_id', p.installation_id, 'base_branch', p.base_branch,
    'pr_number', j.pr_number, 'head_sha', j.head_sha, 'digest', r.digest, 'base_sha', r.base_sha,
    'project_slug', p.slug, 'source_path', 'harness/projects/' || p.slug,
    'artifacts', r.artifacts)), '[]'::jsonb)
  from claimed j join ontology_private.projects p on p.id = j.project_id
  join component_graph_private.revisions r on r.project_id = j.project_id and r.id = j.requested_revision_id
$$;

create function component_graph_private.update_pr(p_job_id uuid, p_state text, p_merged_sha text, p_checks_state text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  job component_graph_private.jobs;
begin
  if p_state is null or p_state not in ('open', 'closed', 'merged')
    or p_checks_state is null or p_checks_state not in ('pending', 'success', 'failure')
    or (p_state = 'merged') is distinct from (p_merged_sha is not null)
    or (p_merged_sha is not null and p_merged_sha !~ '^[0-9a-f]{40}$') then
    return false;
  end if;
  update component_graph_private.jobs
  set pr_state = p_state, merged_sha = p_merged_sha, checks_state = p_checks_state, updated_at = now(),
    next_pr_poll = case when p_state = 'closed' or (p_state = 'merged' and p_checks_state = 'success')
      then null else now() + interval '1 minute' end
  where id = p_job_id and pr_number is not null and next_pr_poll is not null
    and (pr_state <> 'merged' or (p_state = 'merged' and merged_sha = p_merged_sha))
  returning * into job;
  if not found then
    return false;
  end if;
  if p_state = 'merged' and p_checks_state = 'success' and job.status = 'succeeded' then
    insert into component_graph_private.releases (project_id, commit_sha, revision_id)
    values (job.project_id, p_merged_sha, job.requested_revision_id)
    on conflict (project_id, commit_sha) do nothing;
    if not exists (
      select 1 from component_graph_private.releases
      where project_id = job.project_id and commit_sha = p_merged_sha and revision_id = job.requested_revision_id
    ) then
      raise sqlstate 'PT409' using message = 'This checked commit is already bound to another component graph revision.';
    end if;
  end if;
  return true;
end
$$;

revoke execute on all functions in schema component_graph_private from public, anon, authenticated,
  service_role, ontology_worker, ontology_deployer;
revoke execute on function public.component_graph_project(text), public.component_graph_get_job(text, uuid),
  public.component_graph_save_draft(text, integer, jsonb), public.component_graph_enqueue(text, integer, text, uuid)
  from public, anon, authenticated, service_role, ontology_worker, ontology_deployer;
grant usage on schema component_graph_private to authenticated, ontology_worker;
grant execute on function public.component_graph_project(text), public.component_graph_get_job(text, uuid),
  public.component_graph_save_draft(text, integer, jsonb), public.component_graph_enqueue(text, integer, text, uuid)
  to authenticated;
grant execute on function component_graph_private.project_overview(text), component_graph_private.get_job(text, uuid),
  component_graph_private.save_draft(text, integer, jsonb), component_graph_private.enqueue(text, integer, text, uuid)
  to authenticated;
grant execute on function component_graph_private.claim_job(), component_graph_private.job_is_current(uuid, uuid),
  component_graph_private.finish_verification(uuid, uuid, text, text, jsonb, jsonb),
  component_graph_private.finish_pr(uuid, uuid, bigint, text, text),
  component_graph_private.fail_job(uuid, uuid, text, boolean), component_graph_private.tracked_prs(),
  component_graph_private.update_pr(uuid, text, text, text) to ontology_worker;

notify pgrst, 'reload schema';

commit;
