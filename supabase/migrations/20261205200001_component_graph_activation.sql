begin;

create table component_graph_private.activation_events (
  event_id uuid primary key,
  activation_order bigint generated always as identity unique,
  project_id uuid not null,
  environment text not null check (environment ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  commit_sha text not null,
  action text not null check (action in ('record', 'rollback')),
  activated_at timestamptz not null default now(),
  foreign key (project_id, commit_sha)
    references component_graph_private.releases (project_id, commit_sha)
);
create index component_graph_active_environment_idx
  on component_graph_private.activation_events (project_id, environment, activation_order desc);

alter table component_graph_private.activation_events enable row level security;
revoke all on component_graph_private.activation_events from public, anon, authenticated,
  service_role, ontology_worker, ontology_deployer;

create function component_graph_private.record_activation(
  p_slug text, p_environment text, p_commit_sha text, p_digest text, p_event_id uuid, p_action text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  release_project uuid;
begin
  if p_event_id is null or p_action is null or p_action not in ('record', 'rollback')
    or p_environment is null or p_environment !~ '^[a-z0-9][a-z0-9-]{0,62}$' then
    return false;
  end if;

  select releases.project_id into release_project
  from component_graph_private.releases releases
  join ontology_private.projects projects on projects.id = releases.project_id
  join component_graph_private.revisions revisions
    on revisions.project_id = releases.project_id and revisions.id = releases.revision_id
  where projects.slug = p_slug and releases.commit_sha = p_commit_sha and revisions.digest = p_digest;

  if release_project is null or (p_action = 'rollback' and not exists (
    select 1 from component_graph_private.activation_events
    where project_id = release_project and environment = p_environment and commit_sha = p_commit_sha
  )) then
    return false;
  end if;

  insert into component_graph_private.activation_events
    (event_id, project_id, environment, commit_sha, action)
  values (p_event_id, release_project, p_environment, p_commit_sha, p_action)
  on conflict (event_id) do nothing;

  return found or exists (
    select 1 from component_graph_private.activation_events
    where event_id = p_event_id and project_id = release_project and environment = p_environment
      and commit_sha = p_commit_sha and action = p_action
  );
end
$$;

create function component_graph_private.active_deployments(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  member_row ontology_private.members := ontology_private.require_member(p_slug, false);
begin
  return (with active as (
    select distinct on (event.environment)
      event.environment, event.event_id, event.commit_sha, event.action, event.activated_at,
      releases.revision_id
    from component_graph_private.activation_events event
    join component_graph_private.releases releases using (project_id, commit_sha)
    where event.project_id = member_row.project_id
    order by event.environment, event.activation_order desc
  )
  select coalesce(jsonb_agg(to_jsonb(active) order by active.environment), '[]'::jsonb)
  from active);
end
$$;

create function public.component_graph_active(p_slug text)
returns jsonb language sql stable security invoker set search_path = ''
return component_graph_private.active_deployments(p_slug);

create or replace function public.component_graph_project(p_slug text)
returns jsonb language sql stable security invoker set search_path = ''
return component_graph_private.project_overview(p_slug) ||
  jsonb_build_object('deployments', component_graph_private.active_deployments(p_slug));

revoke all on function component_graph_private.record_activation(text, text, text, text, uuid, text),
  component_graph_private.active_deployments(text), public.component_graph_active(text)
  from public, anon, authenticated, service_role, ontology_worker, ontology_deployer;
grant usage on schema component_graph_private to ontology_deployer;
grant execute on function component_graph_private.record_activation(text, text, text, text, uuid, text)
  to ontology_deployer;
grant execute on function component_graph_private.active_deployments(text), public.component_graph_active(text)
  to authenticated;

notify pgrst, 'reload schema';

commit;
