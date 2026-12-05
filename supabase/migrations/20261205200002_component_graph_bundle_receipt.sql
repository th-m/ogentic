begin;

create table component_graph_private.activation_bundles (
  event_id uuid primary key references component_graph_private.activation_events,
  artifact_digest text not null check (artifact_digest ~ '^[0-9a-f]{64}$')
);
create index component_graph_activation_release_idx
  on component_graph_private.activation_events (project_id, environment, commit_sha);

alter table component_graph_private.activation_bundles enable row level security;
revoke all on component_graph_private.activation_bundles from public, anon, authenticated,
  service_role, ontology_worker, ontology_deployer;

create function component_graph_private.eligible_bundle_project(
  p_slug text, p_environment text, p_commit_sha text, p_digest text, p_action text, p_artifact_digest text
)
returns uuid language sql stable set search_path = ''
return (
  select rel.project_id
  from component_graph_private.releases rel
  join ontology_private.projects p on p.id = rel.project_id
  join component_graph_private.revisions r on r.project_id = rel.project_id and r.id = rel.revision_id
  where p.slug = p_slug and rel.commit_sha = p_commit_sha and r.digest = p_digest
    and p_environment ~ '^[a-z0-9][a-z0-9-]{0,62}$' and p_artifact_digest ~ '^[0-9a-f]{64}$'
    and (p_action = 'record' or (p_action = 'rollback' and exists (
      select 1
      from component_graph_private.activation_events a
      join component_graph_private.activation_bundles b on b.event_id = a.event_id
      where a.project_id = rel.project_id and a.environment = p_environment and a.commit_sha = rel.commit_sha
        and b.artifact_digest = p_artifact_digest
    )))
);

create function component_graph_private.activation_is_eligible(
  p_slug text, p_environment text, p_commit_sha text, p_digest text, p_action text, p_artifact_digest text
)
returns boolean language sql stable security definer set search_path = ''
return component_graph_private.eligible_bundle_project(
  p_slug, p_environment, p_commit_sha, p_digest, p_action, p_artifact_digest
) is not null;

create function component_graph_private.record_bundle_activation(
  p_slug text, p_environment text, p_commit_sha text, p_digest text, p_event_id uuid,
  p_action text, p_artifact_digest text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  release_project uuid := component_graph_private.eligible_bundle_project(
    p_slug, p_environment, p_commit_sha, p_digest, p_action, p_artifact_digest
  );
begin
  if release_project is null or p_event_id is null then
    return false;
  end if;

  insert into component_graph_private.activation_events (event_id, project_id, environment, commit_sha, action)
  values (p_event_id, release_project, p_environment, p_commit_sha, p_action)
  on conflict (event_id) do nothing;
  if found then
    insert into component_graph_private.activation_bundles (event_id, artifact_digest)
    values (p_event_id, p_artifact_digest);
    return true;
  end if;

  return exists (
    select 1
    from component_graph_private.activation_events a
    join component_graph_private.activation_bundles b on b.event_id = a.event_id
    where a.event_id = p_event_id and a.project_id = release_project and a.environment = p_environment
      and a.commit_sha = p_commit_sha and a.action = p_action and b.artifact_digest = p_artifact_digest
  );
end
$$;

revoke all on function component_graph_private.eligible_bundle_project(text, text, text, text, text, text),
  component_graph_private.activation_is_eligible(text, text, text, text, text, text),
  component_graph_private.record_bundle_activation(text, text, text, text, uuid, text, text)
  from public, anon, authenticated, service_role, ontology_worker, ontology_deployer;
grant execute on function component_graph_private.activation_is_eligible(text, text, text, text, text, text),
  component_graph_private.record_bundle_activation(text, text, text, text, uuid, text, text)
  to ontology_deployer;

commit;
