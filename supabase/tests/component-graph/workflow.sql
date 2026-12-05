begin;

insert into auth.users (id) values
  ('10000000-0000-4000-8000-100000000001'),
  ('10000000-0000-4000-8000-100000000002'),
  ('10000000-0000-4000-8000-100000000003');

insert into ontology_private.projects (id, slug, name, repository, repository_id, installation_id, base_branch)
values
  ('20000000-0000-4000-8000-100000000001', 'component-graph-demo', 'Component graph demo', 'test/component-graph-demo', 101, 10, 'main'),
  ('20000000-0000-4000-8000-100000000002', 'another-component-project', 'Private project', 'test/other-components', 102, 10, 'main');

insert into ontology_private.members (project_id, user_id, role) values
  ('20000000-0000-4000-8000-100000000001', '10000000-0000-4000-8000-100000000001', 'editor'),
  ('20000000-0000-4000-8000-100000000001', '10000000-0000-4000-8000-100000000002', 'viewer'),
  ('20000000-0000-4000-8000-100000000002', '10000000-0000-4000-8000-100000000003', 'editor');

select set_config('test.component_graph', '{
  "nodes": [{
    "id": "demo", "name": "Demo",
    "project": { "objective": "Plan a component", "acceptanceCriteria": ["An editor can verify it."] }
  }, {
    "id": "planning-card-instance", "name": "Planning card instance",
    "frontend": { "framework": "React" },
    "componentType": { "id": "planning-card", "version": "v1" },
    "sourceFile": { "path": "src/planning-card.tsx", "lineStart": 2 },
    "tableUses": [{ "tableId": "planning-cards", "operations": ["TABLE_OPERATION_SELECT"] }]
  }],
  "relationships": [],
  "componentTypes": [{
    "id": "planning-card", "version": "v1", "name": "Planning card", "layer": "COMPONENT_LAYER_FRONTEND"
  }]
}', true);

set local role anon;
do $$
begin
  perform public.component_graph_project('component-graph-demo');
  raise exception 'anonymous request unexpectedly succeeded';
exception when insufficient_privilege then null;
end
$$;

reset role;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-100000000002';
do $$
declare
  overview jsonb := public.component_graph_project('component-graph-demo');
begin
  if overview ->> 'role' is distinct from 'viewer' or overview #>> '{draft,version}' is distinct from '0' then
    raise exception 'incorrect initial project graph for viewer';
  end if;
  begin
    perform public.component_graph_save_draft('component-graph-demo', 0, '{}');
    raise exception 'viewer saved the graph';
  exception when sqlstate 'PT403' then null;
  end;
  begin
    perform public.component_graph_project('another-component-project');
    raise exception 'cross-project graph read unexpectedly succeeded';
  exception when sqlstate 'PT404' then null;
  end;
  begin
    perform component_graph_private.claim_job();
    raise exception 'user could claim a background job';
  exception when insufficient_privilege then null;
  end;
end
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-100000000001';
do $$
declare
  graph jsonb := current_setting('test.component_graph')::jsonb;
  draft jsonb := public.component_graph_save_draft('component-graph-demo', 0, graph);
  job jsonb;
begin
  if draft ->> 'version' is distinct from '1' or draft -> 'graph' is distinct from graph then
    raise exception 'graph draft changed the no-file definition';
  end if;
  begin
    perform public.component_graph_save_draft('component-graph-demo', 0, '{}');
    raise exception 'outdated editor overwrote the current graph';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.component_graph_save_draft('component-graph-demo', 1, '[]');
    raise exception 'draft accepted an invalid graph envelope';
  exception when sqlstate 'PT422' then null;
  end;
  job := public.component_graph_enqueue('component-graph-demo', 1, 'verify', null);
  if (public.component_graph_enqueue('component-graph-demo', 1, 'verify', null) ->> 'id') is distinct from (job ->> 'id') then
    raise exception 'duplicate verification was enqueued';
  end if;
  if public.component_graph_get_job('component-graph-demo', (job ->> 'id')::uuid) ->> 'id' is distinct from job ->> 'id' then
    raise exception 'individual job could not be read';
  end if;
  begin
    perform public.component_graph_get_job('component-graph-demo', gen_random_uuid());
    raise exception 'unknown job unexpectedly returned a record';
  exception when sqlstate 'PT404' then null;
  end;
end
$$;

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb := component_graph_private.claim_job();
begin
  if job ->> 'kind' is distinct from 'verify' or job -> 'graph' is distinct from current_setting('test.component_graph')::jsonb then
    raise exception 'worker did not receive the immutable draft snapshot';
  end if;
  if component_graph_private.job_is_current((job ->> 'id')::uuid, gen_random_uuid()) then
    raise exception 'an incorrect lease token was accepted';
  end if;
  perform set_config('test.component_graph_job', job ->> 'id', true);
  perform set_config('test.component_graph_token', job ->> 'lease_token', true);
  begin
    perform * from component_graph_private.drafts;
    raise exception 'worker can directly select private draft rows';
  exception when insufficient_privilege then null;
  end;
end
$$;

reset role;
set local role authenticated;
select public.component_graph_save_draft('component-graph-demo', 1, current_setting('test.component_graph')::jsonb) ->> 'version';
select public.component_graph_enqueue('component-graph-demo', 2, 'verify', null) ->> 'status';

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb;
begin
  if component_graph_private.finish_verification(
    current_setting('test.component_graph_job')::uuid, current_setting('test.component_graph_token')::uuid,
    repeat('a', 40), repeat('b', 64), '{"verified":true}', '{}'
  ) is distinct from 'stale' then
    raise exception 'stale graph revision was verified';
  end if;
  job := component_graph_private.claim_job();
  if job ->> 'expected_version' is distinct from '2' or not component_graph_private.job_is_current(
    (job ->> 'id')::uuid, (job ->> 'lease_token')::uuid
  ) then
    raise exception 'current draft was not claimable';
  end if;
  if component_graph_private.finish_verification(
    (job ->> 'id')::uuid, (job ->> 'lease_token')::uuid,
    repeat('a', 40), repeat('b', 64), jsonb_build_object('verified', true, 'graph', job -> 'graph'),
    jsonb_build_object('graph.json', (job -> 'graph')::text, 'manifest.json', 'fixture')
  ) is distinct from 'succeeded' then
    raise exception 'current graph did not become an immutable revision';
  end if;
end
$$;

reset role;
set constraints component_graph_private.component_instance_type_version_fk immediate;
do $$
declare
  instance component_graph_private.component_instance_revisions;
  snapshot component_graph_private.revisions;
begin
  select * into strict snapshot from component_graph_private.revisions
  where project_id = '20000000-0000-4000-8000-100000000001';
  perform component_graph_private.project_instance_revisions(snapshot);
  select * into strict instance from component_graph_private.component_instance_revisions
  where project_id = snapshot.project_id and revision_id = snapshot.id;
  if instance.node_id is distinct from 'planning-card-instance' or instance.type_id is distinct from 'planning-card'
    or instance.type_version is distinct from 'v1' or instance.node is distinct from snapshot.graph #> '{nodes,1}'
    or instance.source_file is distinct from snapshot.graph #> '{nodes,1,sourceFile}'
    or instance.table_uses is distinct from snapshot.graph #> '{nodes,1,tableUses}' then
    raise exception 'verified component instance did not exactly match its snapshot';
  end if;
end
$$;
set constraints component_graph_private.component_instance_type_version_fk deferred;

set local role authenticated;
do $$
declare
  overview jsonb := public.component_graph_project('component-graph-demo');
  revision uuid := (overview #>> '{revisions,0,id}')::uuid;
  job jsonb;
begin
  begin
    perform * from component_graph_private.component_instance_revisions;
    raise exception 'authenticated role can read private instance rows';
  exception when insufficient_privilege then null;
  end;
  if revision is null or jsonb_array_length(overview -> 'component_revisions') is distinct from 1 then
    raise exception 'verified graph and model-only component are missing';
  end if;
  job := public.component_graph_enqueue('component-graph-demo', 2, 'open_pr', revision);
  if (public.component_graph_enqueue('component-graph-demo', 2, 'open_pr', revision) ->> 'id') is distinct from (job ->> 'id') then
    raise exception 'duplicate publication was enqueued';
  end if;
end
$$;

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb := component_graph_private.claim_job();
begin
  if job ->> 'kind' is distinct from 'open_pr' or job ->> 'digest' is distinct from repeat('b', 64) then
    raise exception 'publication lacks exact verified revision';
  end if;
  if component_graph_private.finish_pr(
    (job ->> 'id')::uuid, (job ->> 'lease_token')::uuid, 17,
    'https://github.com/test/component-graph-demo/pull/17', repeat('c', 40)
  ) is distinct from 'succeeded' then
    raise exception 'failed to record publication PR';
  end if;
  if component_graph_private.tracked_prs() #>> '{0,digest}' is distinct from repeat('b', 64) then
    raise exception 'tracked PR lacks exact verified digest';
  end if;
  if not component_graph_private.update_pr((job ->> 'id')::uuid, 'open', null, 'success') then
    raise exception 'could not record checked PR head';
  end if;
  perform set_config('test.component_graph_publish_job', job ->> 'id', true);
end
$$;

reset role;
set local role authenticated;
do $$
begin
  if jsonb_array_length(public.component_graph_project('component-graph-demo') -> 'releases') is distinct from 0 then
    raise exception 'open checked PR created a published release';
  end if;
end
$$;

reset role;
set local role ontology_worker;
do $$
begin
  if not component_graph_private.update_pr(
    current_setting('test.component_graph_publish_job')::uuid, 'merged', repeat('d', 40), 'success'
  ) then
    raise exception 'could not record the checked merge';
  end if;
end
$$;

reset role;
set local role authenticated;
do $$
declare
  overview jsonb := public.component_graph_project('component-graph-demo');
  edited jsonb;
begin
  if overview #>> '{releases,0,commit_sha}' is distinct from repeat('d', 40) then
    raise exception 'checked merge is missing its immutable receipt';
  end if;
  edited := jsonb_set(current_setting('test.component_graph')::jsonb, '{componentTypes,0,name}', '"Changed without a new version"');
  perform public.component_graph_save_draft('component-graph-demo', 2, edited);
  perform public.component_graph_enqueue('component-graph-demo', 3, 'verify', null);
end
$$;

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb := component_graph_private.claim_job();
begin
  if component_graph_private.finish_verification(
    (job ->> 'id')::uuid, (job ->> 'lease_token')::uuid, repeat('d', 40), repeat('e', 64),
    jsonb_build_object('verified', true, 'graph', job -> 'graph'),
    jsonb_build_object('graph.json', (job -> 'graph')::text, 'manifest.json', 'fixture')
  ) is distinct from 'failed' then
    raise exception 'existing component version was rewritten';
  end if;
end
$$;

reset role;
set local role authenticated;
do $$
declare
  overview jsonb := public.component_graph_project('component-graph-demo');
begin
  if jsonb_array_length(overview -> 'revisions') is distinct from 1 or overview #>> '{revisions,0,graph,componentTypes,0,name}' is distinct from 'Planning card' then
    raise exception 'editing the draft changed an immutable graph snapshot';
  end if;
end
$$;

reset role;
insert into component_graph_private.releases (project_id, commit_sha, revision_id)
select project_id, repeat('f', 40), revision_id
from component_graph_private.releases where commit_sha = repeat('d', 40);

set local role ontology_deployer;
do $$
declare
  first_event uuid := '30000000-0000-4000-8000-100000000001';
  next_event uuid := '30000000-0000-4000-8000-100000000002';
  rollback_event uuid := '30000000-0000-4000-8000-100000000003';
begin
  if component_graph_private.record_activation('component-graph-demo', 'production', repeat('c', 40), repeat('b', 64), first_event, 'record') then
    raise exception 'activation accepted a commit without a checked merge';
  end if;
  if component_graph_private.record_activation('component-graph-demo', 'production', repeat('d', 40), repeat('e', 64), first_event, 'record') then
    raise exception 'activation accepted the wrong revision digest';
  end if;
  if not component_graph_private.record_activation('component-graph-demo', 'production', repeat('d', 40), repeat('b', 64), first_event, 'record') or
    not component_graph_private.record_activation('component-graph-demo', 'production', repeat('f', 40), repeat('b', 64), next_event, 'record') then
    raise exception 'a checked release could not be recorded as active';
  end if;
  if component_graph_private.record_activation('component-graph-demo', 'preview', repeat('d', 40), repeat('b', 64), rollback_event, 'rollback') then
    raise exception 'rollback accepted a commit never deployed to that environment';
  end if;
  if not component_graph_private.record_activation('component-graph-demo', 'production', repeat('d', 40), repeat('b', 64), rollback_event, 'rollback') or
    not component_graph_private.record_activation('component-graph-demo', 'production', repeat('f', 40), repeat('b', 64), next_event, 'record') then
    raise exception 'rollback or idempotent replay was rejected';
  end if;
end
$$;

reset role;
set local role authenticated;
do $$
declare
  active jsonb := public.component_graph_active('component-graph-demo');
begin
  if active #>> '{0,commit_sha}' is distinct from repeat('d', 40) or active #>> '{0,action}' is distinct from 'rollback' then
    raise exception 'replaying an old deployment changed the active graph';
  end if;
  begin
    perform public.component_graph_active('another-component-project');
    raise exception 'active graph was exposed across projects';
  exception when sqlstate 'PT404' then null;
  end;
end
$$;

rollback;
