-- ============================================================================
-- Reopen closed sittings/encounters and restore soft-removed combatants.
-- Reopen encounter requires an open sitting and re-checks the one-open-seat
-- rule under a play_sessions FOR UPDATE lock (see F1 concurrency notes).
-- ============================================================================

create or replace function public.restore_encounter_combatant(p_combatant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.play_encounter_combatants%rowtype;
begin
  if p_combatant_id is null then
    raise exception 'invalid input: combatant id is required' using errcode = '22023';
  end if;

  select * into v_row
    from public.play_encounter_combatants c
   where c.id = p_combatant_id;

  if not found then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  perform public.play_require_open_encounter(v_row.play_encounter_id);

  if v_row.status = 'up' then
    return jsonb_build_object(
      'combatant_id', v_row.id,
      'status', 'up',
      'hp', v_row.hp
    );
  end if;

  update public.play_encounter_combatants
     set status = 'up'
   where id = v_row.id;

  return jsonb_build_object(
    'combatant_id', v_row.id,
    'status', 'up',
    'hp', v_row.hp
  );
end;
$$;

comment on function public.restore_encounter_combatant(uuid) is
  'Guide restores a defeated or removed combatant to up in an open encounter.';

revoke all on function public.restore_encounter_combatant(uuid) from public, anon;
grant execute on function public.restore_encounter_combatant(uuid) to authenticated;

create or replace function public.reopen_play_encounter(p_encounter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_session public.play_sessions%rowtype;
  v_conflict text;
begin
  if p_encounter_id is null then
    raise exception 'invalid input: encounter id is required' using errcode = '22023';
  end if;

  select * into v_encounter
    from public.play_encounters e
   where e.id = p_encounter_id;

  if not found then
    raise exception 'encounter not found' using errcode = 'P0002';
  end if;

  select * into v_session
    from public.play_sessions s
   where s.id = v_encounter.play_session_id
   for update;

  if not found then
    raise exception 'play session not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_session.campaign_id);

  if v_session.status <> 'open' then
    raise exception 'play session is not open' using errcode = '22023';
  end if;

  if v_encounter.status = 'open' then
    return jsonb_build_object(
      'play_encounter_id', v_encounter.id,
      'play_session_id', v_session.id,
      'status', 'open'
    );
  end if;

  if v_encounter.status <> 'closed' then
    raise exception 'encounter is not closed' using errcode = '22023';
  end if;

  select pep.character_id into v_conflict
    from public.play_encounter_participants pep
    join public.play_encounters pe on pe.id = pep.play_encounter_id
   where pep.play_encounter_id = v_encounter.id
     and pe.play_session_id = v_session.id
     and exists (
       select 1
         from public.play_encounter_participants other
         join public.play_encounters other_e on other_e.id = other.play_encounter_id
        where other.character_id = pep.character_id
          and other_e.play_session_id = v_session.id
          and other_e.status = 'open'
          and other_e.id <> v_encounter.id
     )
   limit 1;

  if v_conflict is not null then
    raise exception 'character is already in an open encounter' using errcode = '23505';
  end if;

  update public.play_encounters
     set status = 'open',
         closed_at = null,
         turn_state = 'setup',
         turn_index = null,
         table_rev = table_rev + 1
   where id = v_encounter.id;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'play_session_id', v_session.id,
    'status', 'open'
  );
end;
$$;

comment on function public.reopen_play_encounter(uuid) is
  'Guide reopens a closed encounter on an open sitting. Resets turn state to setup. Refuses if any participant already sits in another open encounter.';

revoke all on function public.reopen_play_encounter(uuid) from public, anon;
grant execute on function public.reopen_play_encounter(uuid) to authenticated;

create or replace function public.reopen_play_session(p_play_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.play_sessions%rowtype;
begin
  if p_play_session_id is null then
    raise exception 'invalid input: play session id is required' using errcode = '22023';
  end if;

  select * into v_session
    from public.play_sessions s
   where s.id = p_play_session_id
   for update;

  if not found then
    raise exception 'play session not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_session.campaign_id);

  if v_session.status = 'open' then
    return jsonb_build_object(
      'play_session_id', v_session.id,
      'campaign_id', v_session.campaign_id,
      'status', 'open'
    );
  end if;

  if v_session.status <> 'closed' then
    raise exception 'play session is not closed' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.play_sessions s
     where s.campaign_id = v_session.campaign_id
       and s.status = 'open'
       and s.id <> v_session.id
  ) then
    raise exception 'a session is already open' using errcode = '23505';
  end if;

  update public.play_sessions
     set status = 'open',
         closed_at = null
   where id = v_session.id;

  return jsonb_build_object(
    'play_session_id', v_session.id,
    'campaign_id', v_session.campaign_id,
    'status', 'open'
  );
end;
$$;

comment on function public.reopen_play_session(uuid) is
  'Guide reopens a closed sitting when no other sitting is open. Does not reopen encounters.';

revoke all on function public.reopen_play_session(uuid) from public, anon;
grant execute on function public.reopen_play_session(uuid) to authenticated;
