begin;

insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002'),
  ('10000000-0000-4000-8000-000000000003');

insert into ontology_private.projects (id, slug, name, repository, repository_id, installation_id, base_branch)
values
  ('20000000-0000-4000-8000-000000000001', 'ontology-demo', 'Ontology demo', 'test/ontology-demo', 1, 10, 'main'),
  ('20000000-0000-4000-8000-000000000002', 'private-project', 'Private project', 'test/private-project', 2, 10, 'main');

insert into ontology_private.members (project_id, user_id, role) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'editor'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'viewer'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', 'editor');

set local role anon;
do $$
begin
  perform public.ontology_projects();
  raise exception 'anonymous request unexpectedly succeeded';
exception when insufficient_privilege then null;
end
$$;
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
do $$
begin
  if public.ontology_projects() #>> '{0,role}' <> 'viewer' then
    raise exception 'viewer membership missing';
  end if;
  begin
    perform public.ontology_project('private-project');
    raise exception 'cross-project read unexpectedly succeeded';
  exception when sqlstate 'PT404' then null;
  end;
  begin
    perform public.ontology_save_draft('ontology-demo', 0, '{}');
    raise exception 'viewer saved a draft';
  exception when sqlstate 'PT403' then null;
  end;
  begin
    perform ontology_private.claim_job();
    raise exception 'editor API can execute worker functions';
  exception when insufficient_privilege then null;
  end;
end
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
do $$
declare
  saved jsonb;
  old_job jsonb;
begin
  if jsonb_array_length(public.ontology_projects()) <> 1 then
    raise exception 'project listing included another project';
  end if;
  if public.ontology_project('ontology-demo') #>> '{draft,version}' is distinct from '0' then
    raise exception 'an empty workspace must expose draft version zero';
  end if;
  saved := public.ontology_save_draft('ontology-demo', 0, '{"sample.proto":"bootstrap"}');
  if saved ->> 'version' <> '1' then raise exception 'incorrect initial version'; end if;
  begin
    perform public.ontology_save_draft('ontology-demo', 0, '{}');
    raise exception 'stale draft save succeeded';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.ontology_save_draft('ontology-demo', 1, '{"../unsafe.proto":"bad path"}');
    raise exception 'accepted path outside source root';
  exception when sqlstate 'PT422' then null;
  end;
  old_job := public.ontology_enqueue('ontology-demo', 1, 'verify', null);
  if (public.ontology_enqueue('ontology-demo', 1, 'verify', null) ->> 'id') is distinct from (old_job ->> 'id')
    then raise exception 'queued duplicate verification'; end if;
end
$$;

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb := ontology_private.claim_job();
begin
  if job ->> 'kind' is distinct from 'verify' then raise exception 'worker received wrong job'; end if;
  perform set_config('test.ontology_job_id', job ->> 'id', true);
  perform set_config('test.ontology_lease_token', job ->> 'lease_token', true);
  begin
    perform * from ontology_private.projects;
    raise exception 'worker role can select private project table';
  exception when insufficient_privilege then null;
  end;
end
$$;

reset role;
set local role authenticated;
select public.ontology_save_draft('ontology-demo', 1, '{"sample.proto":"newer draft"}') ->> 'version';
select public.ontology_enqueue('ontology-demo', 2, 'verify', null) ->> 'status';

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb;
  outcome text;
begin
  outcome := ontology_private.finish_verification(
    current_setting('test.ontology_job_id')::uuid, current_setting('test.ontology_lease_token')::uuid,
    repeat('a', 40), repeat('b', 64), '{"verified":true}', '{}');
  if outcome <> 'stale' then raise exception 'stale draft was verified'; end if;

  job := ontology_private.claim_job();
  if job ->> 'expected_version' is distinct from '2' or
      not ontology_private.job_is_current((job ->> 'id')::uuid, (job ->> 'lease_token')::uuid) then
    raise exception 'worker failed to claim current draft';
  end if;
  outcome := ontology_private.finish_verification((job ->> 'id')::uuid, (job ->> 'lease_token')::uuid,
    repeat('a', 40), repeat('b', 64), '{"verified":true}', '{"generated/manifest.json":"{}"}');
  if outcome <> 'succeeded' then raise exception 'current draft was not verified'; end if;
end
$$;

reset role;
set local role authenticated;
do $$
declare
  revision uuid;
  job jsonb;
begin
  revision := (public.ontology_project('ontology-demo') #>> '{revisions,0,id}')::uuid;
  if revision is null then raise exception 'current verification is missing'; end if;
  job := public.ontology_enqueue('ontology-demo', 2, 'open_pr', revision);
  if (public.ontology_enqueue('ontology-demo', 2, 'open_pr', revision) ->> 'id') is distinct from (job ->> 'id')
    then raise exception 'queued duplicate pull request'; end if;
end
$$;

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb := ontology_private.claim_job();
  outcome text;
begin
  if job ->> 'kind' is distinct from 'open_pr' or job ->> 'digest' is distinct from repeat('b', 64)
    then raise exception 'pull request lacks exact revision digest'; end if;
  outcome := ontology_private.finish_pr((job ->> 'id')::uuid, (job ->> 'lease_token')::uuid, 17,
    'https://github.com/test/ontology-demo/pull/17', repeat('c', 40));
  if outcome <> 'succeeded' then raise exception 'failed to record pull request'; end if;
  if ontology_private.tracked_prs() #>> '{0,digest}' is distinct from repeat('b', 64)
    then raise exception 'tracked pull request lacks verified digest'; end if;
  if not ontology_private.update_pr((job ->> 'id')::uuid, 'merged', repeat('d', 40), 'success')
    then raise exception 'failed to reconcile pull request'; end if;
end
$$;

reset role;
set local role ontology_deployer;
do $$
begin
  if ontology_private.record_deployed('ontology-demo', 'preview', repeat('e', 40), repeat('b', 64)) then
    raise exception 'unexpected commit recorded as deployed';
  end if;
  if not ontology_private.record_deployed('ontology-demo', 'preview', repeat('d', 40), repeat('b', 64)) then
    raise exception 'verified merged commit was not recorded as deployed';
  end if;
end
$$;

reset role;
set local role authenticated;
select public.ontology_save_draft('ontology-demo', 2, '{"sample.proto":"invalid next revision"}') ->> 'version';
select public.ontology_enqueue('ontology-demo', 3, 'verify', null) ->> 'status';

reset role;
set local role ontology_worker;
do $$
declare
  job jsonb := ontology_private.claim_job();
  outcome text;
begin
  outcome := ontology_private.finish_verification((job ->> 'id')::uuid, (job ->> 'lease_token')::uuid,
    repeat('d', 40), null, '{"verified":false,"diagnostics":[{"message":"Invalid candidate"}]}', '{}');
  if outcome <> 'failed' then raise exception 'invalid revision was verified'; end if;
end
$$;

reset role;
set local role authenticated;
do $$
begin
  if public.ontology_project('ontology-demo') #>> '{releases,0,commit_sha}' is distinct from repeat('d', 40)
    then raise exception 'missing active release'; end if;
  if jsonb_array_length(public.ontology_project('ontology-demo') -> 'revisions') <> 1 then
    raise exception 'failed verification added a verified revision';
  end if;
end
$$;
rollback;
