-- F5: owner RPCs to rename/edit/soft-delete personal library defs.

create or replace function public.update_encounter_def(
  p_encounter_def_id uuid,
  p_name text,
  p_kind text,
  p_summary text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row public.encounter_defs%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_encounter_def_id is null then
    raise exception 'invalid input: encounter def id is required' using errcode = '22023';
  end if;

  select * into v_row from public.encounter_defs where id = p_encounter_def_id;
  if not found or v_row.deleted_at is not null then
    raise exception 'encounter def not found' using errcode = 'P0002';
  end if;
  if v_row.owner_id <> v_user then
    raise exception 'only the owner may edit this encounter' using errcode = '42501';
  end if;

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if not public.content_kind_valid(v_kind) then
    raise exception 'invalid input: encounter kind' using errcode = '22023';
  end if;

  update public.encounter_defs
     set name = v_name,
         kind = v_kind,
         summary = v_summary,
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'encounter_def_id', v_row.id,
    'name', v_name,
    'kind', v_kind,
    'summary', v_summary
  );
end;
$$;

comment on function public.update_encounter_def(uuid, text, text, text) is
  'Owner renames or edits a private encounter_def.';

revoke all on function public.update_encounter_def(uuid, text, text, text)
  from public, anon;
grant execute on function public.update_encounter_def(uuid, text, text, text)
  to authenticated;

create or replace function public.update_arc_def(
  p_arc_def_id uuid,
  p_name text,
  p_summary text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row public.arc_defs%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_arc_def_id is null then
    raise exception 'invalid input: arc def id is required' using errcode = '22023';
  end if;

  select * into v_row from public.arc_defs where id = p_arc_def_id;
  if not found or v_row.deleted_at is not null then
    raise exception 'arc def not found' using errcode = 'P0002';
  end if;
  if v_row.owner_id <> v_user then
    raise exception 'only the owner may edit this arc' using errcode = '42501';
  end if;

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;

  update public.arc_defs
     set name = v_name,
         summary = v_summary,
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'arc_def_id', v_row.id,
    'name', v_name,
    'summary', v_summary
  );
end;
$$;

comment on function public.update_arc_def(uuid, text, text) is
  'Owner renames or edits a private arc_def.';

revoke all on function public.update_arc_def(uuid, text, text)
  from public, anon;
grant execute on function public.update_arc_def(uuid, text, text)
  to authenticated;

create or replace function public.soft_delete_encounter_def(
  p_encounter_def_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row public.encounter_defs%rowtype;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_encounter_def_id is null then
    raise exception 'invalid input: encounter def id is required' using errcode = '22023';
  end if;

  select * into v_row from public.encounter_defs where id = p_encounter_def_id;
  if not found or v_row.deleted_at is not null then
    raise exception 'encounter def not found' using errcode = 'P0002';
  end if;
  if v_row.owner_id <> v_user then
    raise exception 'only the owner may edit this encounter' using errcode = '42501';
  end if;

  update public.encounter_defs
     set deleted_at = now(),
         updated_at = now()
   where id = v_row.id;

  delete from public.arc_def_members where encounter_def_id = v_row.id;

  return jsonb_build_object('encounter_def_id', v_row.id, 'deleted', true);
end;
$$;

comment on function public.soft_delete_encounter_def(uuid) is
  'Owner soft-deletes an encounter_def and removes it from arc_def memberships.';

revoke all on function public.soft_delete_encounter_def(uuid) from public, anon;
grant execute on function public.soft_delete_encounter_def(uuid) to authenticated;

create or replace function public.soft_delete_arc_def(
  p_arc_def_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row public.arc_defs%rowtype;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_arc_def_id is null then
    raise exception 'invalid input: arc def id is required' using errcode = '22023';
  end if;

  select * into v_row from public.arc_defs where id = p_arc_def_id;
  if not found or v_row.deleted_at is not null then
    raise exception 'arc def not found' using errcode = 'P0002';
  end if;
  if v_row.owner_id <> v_user then
    raise exception 'only the owner may edit this arc' using errcode = '42501';
  end if;

  delete from public.arc_def_members where arc_def_id = v_row.id;

  update public.arc_defs
     set deleted_at = now(),
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object('arc_def_id', v_row.id, 'deleted', true);
end;
$$;

comment on function public.soft_delete_arc_def(uuid) is
  'Owner soft-deletes an arc_def and clears its memberships.';

revoke all on function public.soft_delete_arc_def(uuid) from public, anon;
grant execute on function public.soft_delete_arc_def(uuid) to authenticated;
