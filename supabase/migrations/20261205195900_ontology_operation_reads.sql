begin;

create function ontology_private.get_job(p_slug text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  membership ontology_private.members := ontology_private.require_member(p_slug, false);
  job ontology_private.jobs;
begin
  select * into job from ontology_private.jobs
  where project_id = membership.project_id and id = p_id;
  if not found then
    raise sqlstate 'PT404' using message = 'Operation not found.';
  end if;
  return ontology_private.job_document(job);
end
$$;

create function public.ontology_get_job(p_slug text, p_id uuid)
returns jsonb language sql stable set search_path = ''
return ontology_private.get_job(p_slug, p_id);

revoke all on function ontology_private.get_job(text, uuid), public.ontology_get_job(text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function ontology_private.get_job(text, uuid), public.ontology_get_job(text, uuid) to authenticated;

commit;
