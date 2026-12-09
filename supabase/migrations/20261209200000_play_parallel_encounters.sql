-- ============================================================================
-- Parallel open encounters in one sitting (party split).
-- Drop the one-open-encounter index; snapshot only free seats; block add across
-- opens; add move_encounter_participant.
--
-- Concurrency / invariants:
-- - open / add / move lock the play_sessions row FOR UPDATE so seat mutations
--   for one sitting are serialized. Any future writer that inserts into
--   play_encounter_participants (or reopens an encounter) MUST take the same
--   session lock before checking membership.
-- - BEFORE INSERT trigger play_encounter_participants_one_open rejects a second
--   open-encounter seat for the same character on the sitting.
-- - There is no reopen path today: encounters only go open → closed via
--   close_play_encounter / close_play_session (table is SELECT-only for
--   authenticated; no UPDATE RPC sets status back to open). If reopen is
--   added later, re-validate participants (or extend the trigger) under the
--   same session lock — INSERT alone would not catch a closed→open flip.
-- ============================================================================

drop index if exists public.play_encounters_one_open_idx;

-- ---------------------------------------------------------------------------
-- Enforce: a character sits in at most one *open* encounter per sitting.
-- ---------------------------------------------------------------------------
create or replace function public.play_enforce_one_open_participation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
begin
  select e.play_session_id into v_session
    from public.play_encounters e
   where e.id = new.play_encounter_id;

  if v_session is null then
    raise exception 'encounter not found' using errcode = 'P0002';
  end if;

  if exists (
    select 1
      from public.play_encounter_participants pep
      join public.play_encounters pe on pe.id = pep.play_encounter_id
     where pep.character_id = new.character_id
       and pe.play_session_id = v_session
       and pe.status = 'open'
       and pe.id <> new.play_encounter_id
  ) then
    raise exception 'character is already in an open encounter' using errcode = '23505';
  end if;

  return new;
end;
$$;

comment on function public.play_enforce_one_open_participation() is
  'BEFORE INSERT guard: a character cannot join a second open encounter on the same sitting. Pair with play_sessions FOR UPDATE in writers. No encounter-reopen RPC exists yet; a future closed→open path must re-check seats under that lock.';

revoke all on function public.play_enforce_one_open_participation()
  from public, anon, authenticated;

drop trigger if exists play_encounter_participants_one_open
  on public.play_encounter_participants;

create trigger play_encounter_participants_one_open
  before insert on public.play_encounter_participants
  for each row
  execute function public.play_enforce_one_open_participation();

create or replace function public.open_play_encounter(
  p_play_session_id uuid,
  p_name text,
  p_kind text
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

  v_roster := public.campaign_active_session(v_session.campaign_id);
  v_secrets := v_kind = 'combat';

  insert into public.play_encounters (
    play_session_id, campaign_id, name, kind, opened_by, combatant_secrets
  )
  values (v_session.id, v_session.campaign_id, v_name, v_kind, v_user, v_secrets)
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
    'combatant_secrets', v_secrets
  );
end;
$$;

comment on function public.open_play_encounter(uuid, text, text) is
  'Guide opens an encounter on an open sitting. Multiple opens are allowed. Snapshots seated characters not already in another open encounter. Combat defaults to hidden combatant vitals.';

create or replace function public.add_encounter_participant(
  p_encounter_id uuid,
  p_character_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_roster uuid;
  v_character text := btrim(coalesce(p_character_id, ''));
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);

  perform 1
    from public.play_sessions s
   where s.id = v_encounter.play_session_id
   for update;

  if v_character = '' then
    raise exception 'invalid input: character id is required' using errcode = '22023';
  end if;

  v_roster := public.campaign_active_session(v_encounter.campaign_id);

  if not exists (
    select 1
      from public.session_members sm
      join public.characters c on c.id = sm.character_id
     where sm.session_id = v_roster
       and sm.character_id = v_character
       and c.deleted_at is null
  ) then
    raise exception 'character is not seated in this campaign' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.play_encounter_participants pep
      join public.play_encounters pe on pe.id = pep.play_encounter_id
     where pep.character_id = v_character
       and pe.play_session_id = v_encounter.play_session_id
       and pe.status = 'open'
       and pe.id <> v_encounter.id
  ) then
    raise exception 'character is already in an open encounter' using errcode = '23505';
  end if;

  insert into public.play_encounter_participants (play_encounter_id, character_id)
  values (v_encounter.id, v_character)
  on conflict (play_encounter_id, character_id) do nothing;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'character_id', v_character,
    'added', true
  );
end;
$$;

comment on function public.add_encounter_participant(uuid, text) is
  'Guide returns a seated character to an open encounter. Fails if the character is already in another open encounter of the same sitting.';

create or replace function public.move_encounter_participant(
  p_encounter_id uuid,
  p_character_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_roster uuid;
  v_character text := btrim(coalesce(p_character_id, ''));
  v_removed integer := 0;
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);

  perform 1
    from public.play_sessions s
   where s.id = v_encounter.play_session_id
   for update;

  if v_character = '' then
    raise exception 'invalid input: character id is required' using errcode = '22023';
  end if;

  v_roster := public.campaign_active_session(v_encounter.campaign_id);

  if not exists (
    select 1
      from public.session_members sm
      join public.characters c on c.id = sm.character_id
     where sm.session_id = v_roster
       and sm.character_id = v_character
       and c.deleted_at is null
  ) then
    raise exception 'character is not seated in this campaign' using errcode = '42501';
  end if;

  delete from public.play_encounter_participants pep
   using public.play_encounters pe
   where pep.play_encounter_id = pe.id
     and pep.character_id = v_character
     and pe.play_session_id = v_encounter.play_session_id
     and pe.status = 'open'
     and pe.id <> v_encounter.id;
  get diagnostics v_removed = row_count;

  insert into public.play_encounter_participants (play_encounter_id, character_id)
  values (v_encounter.id, v_character)
  on conflict (play_encounter_id, character_id) do nothing;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'character_id', v_character,
    'moved', true,
    'removed_from_others', v_removed
  );
end;
$$;

comment on function public.move_encounter_participant(uuid, text) is
  'Guide moves a seated character into the target open encounter, removing them from any other open encounter of the same sitting.';

revoke all on function public.move_encounter_participant(uuid, text) from public, anon;
grant execute on function public.move_encounter_participant(uuid, text) to authenticated;
