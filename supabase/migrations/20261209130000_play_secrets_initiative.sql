-- ============================================================================
-- Combatant HP/note secrecy for non-guides, plus initiative fields the guide
-- types before applying turn order.
-- ============================================================================

alter table public.play_encounters
  add column if not exists combatant_secrets boolean not null default false;

comment on column public.play_encounters.combatant_secrets is
  'When true, non-guides read combatants without hp/max_hp/note.';

alter table public.play_encounter_combatants
  add column if not exists initiative numeric;

alter table public.play_encounter_participants
  add column if not exists initiative numeric;

comment on column public.play_encounter_combatants.initiative is
  'Guide-entered initiative for this combatant. Null until set.';
comment on column public.play_encounter_participants.initiative is
  'Guide-entered initiative for this participant. Null until set.';

-- Direct selects would leak HP. Members load combatants through the RPC below.
revoke select on table public.play_encounter_combatants from authenticated;

create or replace function public.play_is_guide(p_campaign_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or p_campaign_id is null then
    return false;
  end if;
  if exists (
    select 1
      from public.campaigns c
     where c.id = p_campaign_id
       and c.deleted_at is null
       and c.is_solo = false
       and c.owner_id = v_user
  ) then
    return true;
  end if;
  return exists (
    select 1
      from public.session_members sm
      join public.sessions s on s.id = sm.session_id
     where s.campaign_id = p_campaign_id
       and s.status = 'active'
       and s.deleted_at is null
       and sm.user_id = v_user
       and sm.role = 'gm'
  );
end;
$$;

comment on function public.play_is_guide(uuid) is
  'True when the caller is the campaign owner or a gm seat.';

revoke all on function public.play_is_guide(uuid) from public, anon;
grant execute on function public.play_is_guide(uuid) to authenticated;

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

  select * into v_session
    from public.play_sessions s
   where s.id = p_play_session_id;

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
  if exists (
    select 1
      from public.play_encounters e
     where e.play_session_id = v_session.id
       and e.status = 'open'
  ) then
    raise exception 'an encounter is already open' using errcode = '23505';
  end if;

  v_roster := public.campaign_active_session(v_session.campaign_id);
  v_secrets := v_kind = 'combat';

  begin
    insert into public.play_encounters (
      play_session_id, campaign_id, name, kind, opened_by, combatant_secrets
    )
    values (v_session.id, v_session.campaign_id, v_name, v_kind, v_user, v_secrets)
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'an encounter is already open' using errcode = '23505';
  end;

  insert into public.play_encounter_participants (play_encounter_id, character_id)
  select v_id, sm.character_id
    from public.session_members sm
    join public.characters c on c.id = sm.character_id
   where sm.session_id = v_roster
     and sm.character_id is not null
     and c.deleted_at is null;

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
  'Guide opens the single encounter of an open sitting. Combat defaults to hidden combatant vitals.';

create or replace function public.set_encounter_combatant_secrets(
  p_encounter_id uuid,
  p_secrets boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);
  if p_secrets is null then
    raise exception 'invalid input: secrets flag is required' using errcode = '22023';
  end if;

  update public.play_encounters
     set combatant_secrets = p_secrets
   where id = v_encounter.id;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'combatant_secrets', p_secrets
  );
end;
$$;

comment on function public.set_encounter_combatant_secrets(uuid, boolean) is
  'Guide toggles whether non-guides see combatant hp and notes.';

revoke all on function public.set_encounter_combatant_secrets(uuid, boolean)
  from public, anon;
grant execute on function public.set_encounter_combatant_secrets(uuid, boolean)
  to authenticated;

create or replace function public.list_play_encounter_combatants(p_encounter_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_guide boolean;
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

  if not (
    public.is_campaign_owner(v_encounter.campaign_id)
    or public.is_campaign_member(v_encounter.campaign_id)
  ) then
    raise exception 'not a campaign member' using errcode = '42501';
  end if;

  v_guide := public.play_is_guide(v_encounter.campaign_id);

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'hp', case
            when v_guide or not v_encounter.combatant_secrets then c.hp
            else null
          end,
          'max_hp', case
            when v_guide or not v_encounter.combatant_secrets then c.max_hp
            else null
          end,
          'note', case
            when v_guide or not v_encounter.combatant_secrets then c.note
            else null
          end,
          'status', c.status,
          'initiative', c.initiative,
          'created_at', c.created_at
        )
        order by c.created_at asc
      )
      from public.play_encounter_combatants c
      where c.play_encounter_id = v_encounter.id
    ),
    '[]'::jsonb
  );
end;
$$;

comment on function public.list_play_encounter_combatants(uuid) is
  'Member-readable combatant list. Masks hp/max_hp/note when secrets are on and the caller is not a guide.';

revoke all on function public.list_play_encounter_combatants(uuid)
  from public, anon;
grant execute on function public.list_play_encounter_combatants(uuid)
  to authenticated;

-- p_entries: [{ "kind": "character"|"combatant", "id": "...", "initiative": number|null }]
create or replace function public.set_encounter_initiative(
  p_encounter_id uuid,
  p_entries jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_entry jsonb;
  v_kind text;
  v_id text;
  v_init numeric;
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'invalid input: entries must be an array' using errcode = '22023';
  end if;

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    v_kind := v_entry ->> 'kind';
    v_id := nullif(v_entry ->> 'id', '');
    if v_entry ->> 'initiative' is null or v_entry ->> 'initiative' = '' then
      v_init := null;
    else
      begin
        v_init := (v_entry ->> 'initiative')::numeric;
      exception
        when others then
          raise exception 'invalid input: initiative' using errcode = '22023';
      end;
    end if;

    if v_kind = 'character' then
      if v_id is null then
        raise exception 'invalid input: character id' using errcode = '22023';
      end if;
      update public.play_encounter_participants
         set initiative = v_init
       where play_encounter_id = v_encounter.id
         and character_id = v_id;
      if not found then
        raise exception 'participant not found' using errcode = 'P0002';
      end if;
    elsif v_kind = 'combatant' then
      if v_id is null then
        raise exception 'invalid input: combatant id' using errcode = '22023';
      end if;
      update public.play_encounter_combatants
         set initiative = v_init
       where play_encounter_id = v_encounter.id
         and id = v_id::uuid;
      if not found then
        raise exception 'combatant not found' using errcode = 'P0002';
      end if;
    else
      raise exception 'invalid input: entry kind' using errcode = '22023';
    end if;
  end loop;

  return jsonb_build_object('play_encounter_id', v_encounter.id, 'updated', true);
end;
$$;

comment on function public.set_encounter_initiative(uuid, jsonb) is
  'Guide sets initiative values for encounter characters and combatants.';

revoke all on function public.set_encounter_initiative(uuid, jsonb)
  from public, anon;
grant execute on function public.set_encounter_initiative(uuid, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: members can no longer SELECT combatants, so postgres_changes on
-- that table would not deliver. Bump play_encounters.table_rev instead; the
-- client already listens to play_encounters and refetches via the list RPC.
-- ---------------------------------------------------------------------------
alter table public.play_encounters
  add column if not exists table_rev bigint not null default 0;

comment on column public.play_encounters.table_rev is
  'Monotonic bump when combatants change, so Realtime can refresh without SELECT on combatants.';

create or replace function public.play_bump_encounter_table_rev()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter_id uuid;
begin
  v_encounter_id := coalesce(new.play_encounter_id, old.play_encounter_id);
  if v_encounter_id is null then
    return coalesce(new, old);
  end if;
  update public.play_encounters
     set table_rev = table_rev + 1
   where id = v_encounter_id;
  return coalesce(new, old);
end;
$$;

revoke all on function public.play_bump_encounter_table_rev()
  from public, anon, authenticated;

drop trigger if exists play_encounter_combatants_bump_rev
  on public.play_encounter_combatants;

create trigger play_encounter_combatants_bump_rev
  after insert or update or delete on public.play_encounter_combatants
  for each row execute function public.play_bump_encounter_table_rev();
