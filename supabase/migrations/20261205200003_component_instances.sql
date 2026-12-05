begin;

create table component_graph_private.component_instance_revisions (
  project_id uuid not null,
  revision_id uuid not null,
  node_id text not null,
  type_id text not null,
  type_version text not null,
  node jsonb not null check (
    jsonb_typeof(node) = 'object'
    and node -> 'id' is not distinct from to_jsonb(node_id)
    and node #> '{componentType,id}' is not distinct from to_jsonb(type_id)
    and node #> '{componentType,version}' is not distinct from to_jsonb(type_version)
  ),
  source_file jsonb generated always as (node -> 'sourceFile') stored
    check (source_file is null or jsonb_typeof(source_file) = 'object'),
  table_uses jsonb generated always as (coalesce(node -> 'tableUses', '[]'::jsonb)) stored
    not null check (jsonb_typeof(table_uses) = 'array'),
  primary key (project_id, revision_id, node_id),
  foreign key (project_id, revision_id)
    references component_graph_private.revisions (project_id, id) on delete cascade,
  constraint component_instance_type_version_fk foreign key (project_id, type_id, type_version)
    references component_graph_private.component_revisions (project_id, type_id, type_version)
    deferrable initially deferred
);

create index component_instance_revisions_type_idx
  on component_graph_private.component_instance_revisions (project_id, type_id, type_version);

alter table component_graph_private.component_instance_revisions enable row level security;
revoke all on component_graph_private.component_instance_revisions from public, anon, authenticated,
  service_role, ontology_worker, ontology_deployer;

create function component_graph_private.project_instance_revisions(snapshot component_graph_private.revisions)
returns void language sql set search_path = ''
as $$
  insert into component_graph_private.component_instance_revisions
    (project_id, revision_id, node_id, type_id, type_version, node)
  select snapshot.project_id, snapshot.id, instance.node ->> 'id',
    instance.node #>> '{componentType,id}', instance.node #>> '{componentType,version}', instance.node
  from jsonb_array_elements(coalesce(snapshot.graph -> 'nodes', '[]'::jsonb)) as instance(node)
  where instance.node ? 'componentType'
  on conflict (project_id, revision_id, node_id) do nothing;
$$;

create function component_graph_private.project_new_instance_revisions()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform component_graph_private.project_instance_revisions(new);
  return new;
end
$$;

create trigger project_component_instances after insert on component_graph_private.revisions
for each row execute function component_graph_private.project_new_instance_revisions();

do $$
begin
  perform component_graph_private.project_instance_revisions(snapshot)
  from component_graph_private.revisions snapshot;
end
$$;

revoke execute on function component_graph_private.project_instance_revisions(component_graph_private.revisions),
  component_graph_private.project_new_instance_revisions()
  from public, anon, authenticated, service_role, ontology_worker, ontology_deployer;

commit;
