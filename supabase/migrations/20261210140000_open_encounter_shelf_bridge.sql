-- F4: open_play_encounter may link a live scene to shelf encounter/arc rows.

drop function if exists public.open_play_encounter(uuid, text, text);

create or replace function public.open_play_encounter(
  p_play_session_id uuid,
  p_name text,
  p_kind text,
  p_campaign_encounter_id uuid default null,
  p_campaign_arc_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.play_sessions%rowtype;
  v_user uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_roster uuid;
  v_id uuid;
  v_secrets boolean;
  v_shelf public.campaign_encounters%rowtype;
begin
  if p_play_session_id is null then
    raise exception 'invalid input: play session id is required' using errcode = '22023';
  end if;

  -- Serialize open/add/move for this sitting against concurrent snapshots.
  select * into v_session
    from public.play_sessions s
   where s.id = p_play_session_id
   for update;

  if not found then
    raise exception 'play session not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_session.campaign_id);

  if v_session.status <> 'open' then
    raise exception 'play session is not open' using errcode = '22023';
  end if;
  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if v_kind not in ('combat', 'social', 'exploration', 'other') then
    raise exception 'invalid input: encounter kind' using errcode = '22023';
  end if;

  if p_campaign_encounter_id is not null then
    select * into v_shelf
      from public.campaign_encounters e
     where e.id = p_campaign_encounter_id;
    if not found or v_shelf.deleted_at is not null
       or v_shelf.campaign_id <> v_session.campaign_id then
      raise exception 'campaign encounter not found' using errcode = 'P0002';
    end if;
  end if;

  if p_campaign_arc_id is not null then
    if not exists (
      select 1 from public.campaign_arcs a
       where a.id = p_campaign_arc_id
         and a.campaign_id = v_session.campaign_id
         and a.deleted_at is null
    ) then
      raise exception 'campaign arc not found' using errcode = 'P0002';
    end if;
  end if;

  if p_campaign_arc_id is not null and p_campaign_encounter_id is null then
    raise exception 'invalid input: campaign encounter required with arc'
      using errcode = '22023';
  end if;

  v_roster := public.campaign_active_session(v_session.campaign_id);
  v_secrets := v_kind = 'combat';

  insert into public.play_encounters (
    play_session_id, campaign_id, name, kind, opened_by, combatant_secrets,
    campaign_encounter_id, campaign_arc_id
  )
  values (
    v_session.id, v_session.campaign_id, v_name, v_kind, v_user, v_secrets,
    p_campaign_encounter_id, p_campaign_arc_id
  )
  returning id into v_id;

  -- Snapshot seated characters that are not already in another open encounter
  -- of this sitting (first open gets everyone; later opens get the free seats).
  insert into public.play_encounter_participants (play_encounter_id, character_id)
  select v_id, sm.character_id
    from public.session_members sm
    join public.characters c on c.id = sm.character_id
   where sm.session_id = v_roster
     and sm.character_id is not null
     and c.deleted_at is null
     and not exists (
       select 1
         from public.play_encounter_participants pep
         join public.play_encounters pe on pe.id = pep.play_encounter_id
        where pep.character_id = sm.character_id
          and pe.play_session_id = v_session.id
          and pe.status = 'open'
          and pe.id <> v_id
     );

  return jsonb_build_object(
    'play_encounter_id', v_id,
    'play_session_id', v_session.id,
    'campaign_id', v_session.campaign_id,
    'name', v_name,
    'kind', v_kind,
    'status', 'open',
    'combatant_secrets', v_secrets,
    'campaign_encounter_id', p_campaign_encounter_id,
    'campaign_arc_id', p_campaign_arc_id
  );
end;
$$;

comment on function public.open_play_encounter(uuid, text, text, uuid, uuid) is
  'Guide opens an encounter on an open sitting. Optional shelf bridges set campaign_encounter_id / campaign_arc_id. Multiple opens are allowed.';

revoke all on function public.open_play_encounter(uuid, text, text, uuid, uuid)
  from public, anon;
grant execute on function public.open_play_encounter(uuid, text, text, uuid, uuid)
  to authenticated;
