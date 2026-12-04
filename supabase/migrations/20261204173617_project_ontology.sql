begin;

create schema ontology_private;
revoke all on schema ontology_private from public, anon, authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ontology_worker') then
    create role ontology_worker nologin nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'ontology_deployer') then
    create role ontology_deployer nologin nobypassrls;
  end if;
end
$$;

create table ontology_private.projects (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 63),
  name text not null check (length(btrim(name)) between 1 and 180),
  repository text not null check (repository ~ '^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$'),
  repository_id bigint not null check (repository_id > 0),
  installation_id bigint not null check (installation_id > 0),
  base_branch text not null check (length(btrim(base_branch)) between 1 and 180),
  source_path text generated always as ('ontology/projects/' || slug) stored
);

create table ontology_private.members (
  project_id uuid not null references ontology_private.projects on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('viewer', 'editor', 'maintainer')),
  primary key (project_id, user_id)
);
create index ontology_members_user_idx on ontology_private.members (user_id, project_id);

create table ontology_private.drafts (
  project_id uuid primary key references ontology_private.projects on delete cascade,
  version integer not null default 1 check (version > 0),
  files jsonb not null check (jsonb_typeof(files) = 'object'),
  updated_at timestamptz not null default now()
);

create table ontology_private.revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references ontology_private.projects on delete cascade,
  draft_version integer not null check (draft_version > 0),
  verified_by uuid,
  base_sha text not null check (base_sha ~ '^[0-9a-f]{40}$'),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  files jsonb not null check (jsonb_typeof(files) = 'object'),
  artifacts jsonb not null check (jsonb_typeof(artifacts) = 'object'),
  report jsonb not null check ((report -> 'verified') is not distinct from 'true'::jsonb),
  created_at timestamptz not null default now(),
  unique (project_id, draft_version, digest, base_sha),
  unique (project_id, id)
);
create index ontology_revisions_history_idx on ontology_private.revisions (project_id, created_at desc);

create table ontology_private.jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references ontology_private.projects on delete cascade,
  draft_version integer not null check (draft_version > 0),
  actor_id uuid not null,
  kind text not null check (kind in ('verify', 'open_pr')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'stale')),
  files jsonb not null check (jsonb_typeof(files) = 'object'),
  requested_revision_id uuid,
  revision_id uuid,
  report jsonb,
  error text,
  lease_token uuid,
  lease_until timestamptz,
  attempts integer not null default 0,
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
  foreign key (project_id, requested_revision_id) references ontology_private.revisions (project_id, id),
  foreign key (project_id, revision_id) references ontology_private.revisions (project_id, id),
  unique nulls not distinct (project_id, draft_version, kind, requested_revision_id),
  check ((kind = 'open_pr') = (requested_revision_id is not null))
);
create index ontology_jobs_claim_idx on ontology_private.jobs (available_at, created_at)
  where status in ('queued', 'running');
create index ontology_jobs_history_idx on ontology_private.jobs (project_id, created_at desc);
create index ontology_jobs_pr_poll_idx on ontology_private.jobs (next_pr_poll)
  where pr_number is not null;

create table ontology_private.releases (
  project_id uuid not null references ontology_private.projects on delete cascade,
  environment text not null check (environment ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  revision_id uuid not null,
  deployed_at timestamptz not null default now(),
  primary key (project_id, environment, commit_sha),
  foreign key (project_id, revision_id) references ontology_private.revisions (project_id, id)
);

alter table ontology_private.projects enable row level security;
alter table ontology_private.members enable row level security;
alter table ontology_private.drafts enable row level security;
alter table ontology_private.revisions enable row level security;
alter table ontology_private.jobs enable row level security;
alter table ontology_private.releases enable row level security;

revoke all on all tables in schema ontology_private from public, anon, authenticated,
  service_role, ontology_worker, ontology_deployer;

-- These routines form the Data API boundary. Private routines performing work as
-- the table owner authorize the request against membership before touching rows.
create function ontology_private.require_member(p_slug text, p_write boolean)
returns ontology_private.members
language plpgsql stable security definer set search_path = ''
as $$
declare
  member_row ontology_private.members;
begin
  if auth.uid() is null then
    raise sqlstate 'PT401' using message = 'Sign in to access projects.';
  end if;
  select m.* into member_row
  from ontology_private.members m
  join ontology_private.projects p on p.id = m.project_id
  where p.slug = p_slug and m.user_id = auth.uid();
  if not found then
    raise sqlstate 'PT404' using message = 'Project not found.';
  end if;
  if p_write and member_row.role not in ('editor', 'maintainer') then
    raise sqlstate 'PT403' using message = 'Editing requires project editor access.';
  end if;
  return member_row;
end
$$;

create function ontology_private.project_document(p ontology_private.projects)
returns jsonb language sql immutable set search_path = ''
return jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name,
  'repository', p.repository, 'base_branch', p.base_branch);

create function ontology_private.draft_document(d ontology_private.drafts)
returns jsonb language sql immutable set search_path = ''
return jsonb_build_object('version', coalesce(d.version, 0), 'files', coalesce(d.files, '{}'::jsonb),
  'updated_at', d.updated_at);

create function ontology_private.job_document(j ontology_private.jobs)
returns jsonb language sql immutable set search_path = ''
return jsonb_build_object('id', j.id, 'kind', j.kind, 'status', j.status,
  'draft_version', j.draft_version, 'revision_id', j.revision_id,
  'report', j.report, 'error', j.error, 'pr_number', j.pr_number, 'pr_url', j.pr_url,
  'pr_state', j.pr_state, 'checks_state', j.checks_state,
  'created_at', j.created_at, 'updated_at', j.updated_at);

create function ontology_private.list_projects()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise sqlstate 'PT401' using message = 'Sign in to access projects.';
  end if;
  return (
    select coalesce(jsonb_agg(ontology_private.project_document(p)
      || jsonb_build_object('role', m.role) order by p.slug), '[]'::jsonb)
    from ontology_private.projects p
    join ontology_private.members m on m.project_id = p.id
    where m.user_id = auth.uid()
  );
end
$$;

create function ontology_private.project_overview(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, false);
begin
  return (
    select jsonb_build_object(
      'project', ontology_private.project_document(p),
      'role', member_row.role,
      'draft', ontology_private.draft_document(d),
      'jobs', coalesce((
        select jsonb_agg(ontology_private.job_document(j) order by j.created_at desc)
        from (
          select * from ontology_private.jobs where project_id = p.id
          order by created_at desc limit 30
        ) j
      ), '[]'::jsonb),
      'revisions', coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'digest', r.digest, 'base_sha', r.base_sha,
          'draft_version', r.draft_version, 'report', r.report, 'created_at', r.created_at)
          order by r.created_at desc)
        from (
          select * from ontology_private.revisions where project_id = p.id
          order by created_at desc limit 30
        ) r
      ), '[]'::jsonb),
      'releases', coalesce((
        select jsonb_agg(to_jsonb(r) - 'project_id' order by r.deployed_at desc)
        from (
          select * from ontology_private.releases where project_id = p.id
          order by deployed_at desc limit 30
        ) r
      ), '[]'::jsonb)
    )
    from ontology_private.projects p
    left join ontology_private.drafts d on d.project_id = p.id
    where p.id = member_row.project_id
  );
end
$$;

create function ontology_private.save_draft(p_slug text, p_expected_version integer, p_files jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, true);
  saved ontology_private.drafts;
begin
  if p_files is null or jsonb_typeof(p_files) <> 'object' or octet_length(p_files::text) > 1048576 then
    raise sqlstate 'PT422' using message = 'Supply a source bundle of at most 1 MiB.';
  end if;
  if (select count(*) from jsonb_each(p_files)) > 64 or exists (
    select 1 from jsonb_each(p_files) f(path, contents)
    where length(f.path) > 240
      or f.path !~ '^(([A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.proto|fixtures\.json|ontology\.lock)$'
      or f.path like 'google/%' or f.path like 'ogentic/ontology/%'
      or jsonb_typeof(f.contents) <> 'string'
  ) then
    raise sqlstate 'PT422' using message = 'The source bundle contains unsupported paths or file contents.';
  end if;
  if p_expected_version = 0 then
    insert into ontology_private.drafts (project_id, files)
    values (member_row.project_id, p_files)
    on conflict do nothing returning * into saved;
  else
    update ontology_private.drafts
    set files = p_files, version = version + 1, updated_at = now()
    where project_id = member_row.project_id and version = p_expected_version
    returning * into saved;
  end if;
  if saved.project_id is null then
    raise sqlstate 'PT409' using message = 'The draft changed. Reload it before saving.';
  end if;
  return ontology_private.draft_document(saved);
end
$$;

create function ontology_private.enqueue(
  p_slug text, p_expected_version integer, p_kind text, p_revision_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, true);
  draft_row ontology_private.drafts;
  job ontology_private.jobs;
begin
  if p_kind is null or p_kind not in ('verify', 'open_pr')
    or (p_kind = 'open_pr') <> (p_revision_id is not null) then
    raise sqlstate 'PT422' using message = 'A pull request requires a verified revision.';
  end if;

  select * into draft_row from ontology_private.drafts
  where project_id = member_row.project_id for share;
  if not found or draft_row.version is distinct from p_expected_version then
    raise sqlstate 'PT409' using message = 'The draft changed. Reload it before continuing.';
  end if;

  if p_kind = 'open_pr' and not exists (
    select 1 from ontology_private.revisions
    where project_id = member_row.project_id and id = p_revision_id and draft_version = draft_row.version
  ) then
    raise sqlstate 'PT409' using message = 'Verify the current draft before opening a pull request.';
  end if;

  insert into ontology_private.jobs
    (project_id, draft_version, actor_id, kind, files, requested_revision_id, revision_id)
  values (member_row.project_id, draft_row.version, member_row.user_id,
    p_kind, draft_row.files, p_revision_id, p_revision_id)
  on conflict (project_id, draft_version, kind, requested_revision_id) do nothing
  returning * into job;

  if job.id is null then
    select * into job from ontology_private.jobs
    where project_id = member_row.project_id and draft_version = draft_row.version and kind = p_kind
      and requested_revision_id is not distinct from p_revision_id for update;

    if job.status in ('failed', 'stale') or (p_kind = 'verify' and job.status = 'succeeded') then
      update ontology_private.jobs
      set status = 'queued', actor_id = member_row.user_id, attempts = 0, available_at = now(),
        updated_at = now(), report = null, error = null, revision_id = p_revision_id
      where id = job.id returning * into job;
    end if;
  end if;

  return ontology_private.job_document(job);
end
$$;

create function public.ontology_projects()
returns jsonb language sql stable set search_path = ''
return ontology_private.list_projects();

create function public.ontology_project(p_slug text)
returns jsonb language sql stable set search_path = ''
return ontology_private.project_overview(p_slug);

create function public.ontology_save_draft(p_slug text, p_expected_version integer, p_files jsonb)
returns jsonb language sql set search_path = ''
return ontology_private.save_draft(p_slug, p_expected_version, p_files);

create function public.ontology_enqueue(
  p_slug text, p_expected_version integer, p_kind text, p_revision_id uuid
)
returns jsonb language sql set search_path = ''
return ontology_private.enqueue(p_slug, p_expected_version, p_kind, p_revision_id);

create function ontology_private.job_matches_draft(j ontology_private.jobs)
returns boolean language sql stable set search_path = ''
return exists (select 1 from ontology_private.drafts d
    where d.project_id = j.project_id and d.version = j.draft_version)
  and exists (select 1 from ontology_private.members m
    where m.project_id = j.project_id and m.user_id = j.actor_id and m.role in ('editor', 'maintainer'));

create function ontology_private.claim_job()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  job ontology_private.jobs;
  project ontology_private.projects;
  revision ontology_private.revisions;
begin
  loop
    select * into job from ontology_private.jobs
    where (status = 'queued' and available_at <= now()) or (status = 'running' and lease_until <= now())
    order by available_at, created_at limit 1 for update skip locked;
    if not found then
      return null;
    end if;
    if not ontology_private.job_matches_draft(job) or job.attempts >= 5 then
      update ontology_private.jobs
      set status = case when job.attempts >= 5 then 'failed' else 'stale' end,
        error = case when job.attempts >= 5 then 'The job ran out of retries.' else 'The draft or editor access changed.' end,
        lease_token = null, lease_until = null, updated_at = now()
      where id = job.id;
      continue;
    end if;
    update ontology_private.jobs
    set status = 'running', attempts = attempts + 1, lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes', updated_at = now()
    where id = job.id returning * into job;
    select * into project from ontology_private.projects where id = job.project_id;
    select * into revision from ontology_private.revisions where id = job.requested_revision_id;
    return jsonb_build_object(
      'id', job.id, 'lease_token', job.lease_token, 'kind', job.kind, 'expected_version', job.draft_version,
      'project_id', project.id, 'project_slug', project.slug, 'files', job.files,
      'repository', project.repository, 'repository_id', project.repository_id,
      'installation_id', project.installation_id, 'base_branch', project.base_branch, 'source_path', project.source_path,
      'revision_id', revision.id, 'base_sha', revision.base_sha, 'digest', revision.digest,
      'artifacts', revision.artifacts, 'attempts', job.attempts
    );
  end loop;
end
$$;

create function ontology_private.job_is_current(p_job_id uuid, p_lease_token uuid)
returns boolean language sql stable security definer set search_path = ''
return exists (
  select 1 from ontology_private.jobs j where j.id = p_job_id and j.lease_token = p_lease_token
    and j.status = 'running' and j.lease_until > now() and ontology_private.job_matches_draft(j)
);

create function ontology_private.lock_leased_job(p_job_id uuid, p_lease_token uuid)
returns ontology_private.jobs language plpgsql set search_path = ''
as $$
declare
  job ontology_private.jobs;
begin
  select * into job from ontology_private.jobs
  where id = p_job_id and lease_token = p_lease_token and status = 'running' and lease_until > now()
  for update;
  if found then
    perform 1 from ontology_private.drafts where project_id = job.project_id for share;
    perform 1 from ontology_private.members where project_id = job.project_id and user_id = job.actor_id for share;
  end if;
  return job;
end
$$;

create function ontology_private.finish_verification(
  p_job_id uuid, p_lease_token uuid, p_base_sha text, p_digest text, p_report jsonb, p_artifacts jsonb
)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  job ontology_private.jobs := ontology_private.lock_leased_job(p_job_id, p_lease_token);
  revision uuid;
  final_status text;
begin
  if job.id is null or job.kind <> 'verify' then
    return 'stale';
  end if;
  if not ontology_private.job_matches_draft(job) then
    final_status := 'stale';
  elsif (p_report -> 'verified') is distinct from 'true'::jsonb then
    final_status := 'failed';
  else
    insert into ontology_private.revisions
      (project_id, draft_version, verified_by, base_sha, digest, files, report, artifacts)
    values (job.project_id, job.draft_version, job.actor_id, p_base_sha, p_digest, job.files, p_report, p_artifacts)
    on conflict (project_id, draft_version, digest, base_sha) do nothing
    returning id into revision;
    if revision is null then
      select id into revision from ontology_private.revisions
      where project_id = job.project_id and draft_version = job.draft_version and digest = p_digest and base_sha = p_base_sha;
    end if;
    final_status := 'succeeded';
  end if;
  update ontology_private.jobs
  set status = final_status, revision_id = revision, report = p_report, lease_token = null,
    lease_until = null, updated_at = now()
  where id = job.id;
  return final_status;
end
$$;

create function ontology_private.finish_pr(
  p_job_id uuid, p_lease_token uuid, p_pr_number bigint, p_pr_url text, p_head_sha text
)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  job ontology_private.jobs := ontology_private.lock_leased_job(p_job_id, p_lease_token);
  final_status text;
begin
  if job.id is null or job.kind <> 'open_pr' then
    return 'stale';
  end if;
  final_status := case when ontology_private.job_matches_draft(job) then 'succeeded' else 'stale' end;
  update ontology_private.jobs
  set status = final_status, pr_number = p_pr_number, pr_url = p_pr_url, head_sha = p_head_sha,
    pr_state = 'open', checks_state = 'pending', next_pr_poll = now(),
    lease_token = null, lease_until = null, updated_at = now()
  where id = job.id;
  return final_status;
end
$$;

create function ontology_private.fail_job(p_job_id uuid, p_lease_token uuid, p_message text, p_retryable boolean)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  job ontology_private.jobs := ontology_private.lock_leased_job(p_job_id, p_lease_token);
  final_status text;
begin
  if job.id is null then
    return 'stale';
  end if;
  final_status := case
    when not ontology_private.job_matches_draft(job) then 'stale'
    when p_retryable and job.attempts < 5 then 'queued'
    else 'failed'
  end;
  update ontology_private.jobs
  set status = final_status, error = left(p_message, 1000), lease_token = null, lease_until = null,
    available_at = now() + job.attempts * interval '15 seconds', updated_at = now()
  where id = job.id;
  return final_status;
end
$$;

create function ontology_private.tracked_prs()
returns jsonb language sql security definer set search_path = ''
as $$
  with due as (
    select id from ontology_private.jobs where pr_number is not null and next_pr_poll <= now()
    order by next_pr_poll limit 20 for update skip locked
  ), claimed as (
    update ontology_private.jobs j set next_pr_poll = now() + interval '2 minutes'
    from due where j.id = due.id returning j.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'repository', p.repository,
    'repository_id', p.repository_id, 'installation_id', p.installation_id, 'base_branch', p.base_branch,
    'pr_number', j.pr_number, 'head_sha', j.head_sha, 'digest', r.digest, 'base_sha', r.base_sha,
    'project_slug', p.slug, 'source_path', p.source_path)), '[]'::jsonb)
  from claimed j join ontology_private.projects p on p.id = j.project_id
  join ontology_private.revisions r on r.id = j.requested_revision_id
$$;

create function ontology_private.update_pr(p_job_id uuid, p_state text, p_merged_sha text, p_checks_state text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update ontology_private.jobs
  set pr_state = p_state, merged_sha = p_merged_sha, checks_state = p_checks_state, updated_at = now(),
    next_pr_poll = case when p_state = 'closed' or (p_state = 'merged' and p_checks_state = 'success')
      then null else now() + interval '1 minute' end
  where id = p_job_id and pr_number is not null and next_pr_poll is not null;
  return found;
end
$$;

create function ontology_private.record_deployed(
  p_slug text, p_environment text, p_commit_sha text, p_digest text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  revisions_matched integer;
begin
  insert into ontology_private.releases (project_id, environment, commit_sha, revision_id)
  select p.id, p_environment, p_commit_sha, r.id
  from ontology_private.projects p
  join ontology_private.revisions r on r.project_id = p.id and r.digest = p_digest
  join ontology_private.jobs j on j.project_id = p.id and j.requested_revision_id = r.id
  where p.slug = p_slug and j.merged_sha = p_commit_sha and j.pr_state = 'merged' and j.checks_state = 'success'
  order by j.updated_at desc limit 1
  on conflict do nothing;
  get diagnostics revisions_matched = row_count;
  return revisions_matched = 1 or exists (
    select 1 from ontology_private.releases l
    join ontology_private.projects p on p.id = l.project_id
    join ontology_private.revisions r on r.id = l.revision_id
    where p.slug = p_slug and l.environment = p_environment and l.commit_sha = p_commit_sha and r.digest = p_digest
  );
end
$$;

revoke execute on all functions in schema ontology_private from public, anon, authenticated, service_role,
  ontology_worker, ontology_deployer;
revoke execute on function public.ontology_projects(), public.ontology_project(text),
  public.ontology_save_draft(text, integer, jsonb), public.ontology_enqueue(text, integer, text, uuid)
  from public, anon, authenticated, service_role;
grant usage on schema ontology_private to authenticated, ontology_worker, ontology_deployer;
grant execute on function public.ontology_projects(), public.ontology_project(text),
  public.ontology_save_draft(text, integer, jsonb), public.ontology_enqueue(text, integer, text, uuid)
  to authenticated;
grant execute on function ontology_private.list_projects(), ontology_private.project_overview(text),
  ontology_private.save_draft(text, integer, jsonb), ontology_private.enqueue(text, integer, text, uuid)
  to authenticated;
grant execute on function ontology_private.claim_job(), ontology_private.job_is_current(uuid, uuid),
  ontology_private.finish_verification(uuid, uuid, text, text, jsonb, jsonb),
  ontology_private.finish_pr(uuid, uuid, bigint, text, text),
  ontology_private.fail_job(uuid, uuid, text, boolean), ontology_private.tracked_prs(),
  ontology_private.update_pr(uuid, text, text, text) to ontology_worker;
grant execute on function ontology_private.record_deployed(text, text, text, text) to ontology_deployer;

commit;
