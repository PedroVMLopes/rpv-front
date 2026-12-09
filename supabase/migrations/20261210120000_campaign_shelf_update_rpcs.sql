-- F3: guide RPCs to rename/edit shelf rows (F2 tables were SELECT-only for clients).

create or replace function public.update_campaign_encounter(
  p_campaign_encounter_id uuid,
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
  v_row public.campaign_encounters%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
begin
  if p_campaign_encounter_id is null then
    raise exception 'invalid input: campaign encounter id is required' using errcode = '22023';
  end if;

  select * into v_row from public.campaign_encounters where id = p_campaign_encounter_id;
  if not found or v_row.deleted_at is not null then
    raise exception 'campaign encounter not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_row.campaign_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if not public.content_kind_valid(v_kind) then
    raise exception 'invalid input: encounter kind' using errcode = '22023';
  end if;

  update public.campaign_encounters
     set name = v_name,
         kind = v_kind,
         summary = v_summary,
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'campaign_encounter_id', v_row.id,
    'campaign_id', v_row.campaign_id,
    'name', v_name,
    'kind', v_kind,
    'summary', v_summary
  );
end;
$$;

comment on function public.update_campaign_encounter(uuid, text, text, text) is
  'Guide renames or edits a campaign shelf encounter.';

revoke all on function public.update_campaign_encounter(uuid, text, text, text)
  from public, anon;
grant execute on function public.update_campaign_encounter(uuid, text, text, text)
  to authenticated;

create or replace function public.update_campaign_arc(
  p_campaign_arc_id uuid,
  p_name text,
  p_summary text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.campaign_arcs%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
begin
  if p_campaign_arc_id is null then
    raise exception 'invalid input: campaign arc id is required' using errcode = '22023';
  end if;

  select * into v_row from public.campaign_arcs where id = p_campaign_arc_id;
  if not found or v_row.deleted_at is not null then
    raise exception 'campaign arc not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_row.campaign_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;

  update public.campaign_arcs
     set name = v_name,
         summary = v_summary,
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'campaign_arc_id', v_row.id,
    'campaign_id', v_row.campaign_id,
    'name', v_name,
    'summary', v_summary
  );
end;
$$;

comment on function public.update_campaign_arc(uuid, text, text) is
  'Guide renames or edits a campaign shelf arc.';

revoke all on function public.update_campaign_arc(uuid, text, text)
  from public, anon;
grant execute on function public.update_campaign_arc(uuid, text, text)
  to authenticated;
