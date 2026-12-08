-- ============================================================================
-- Play encounters: one open scene inside an open play session.
-- Kind is an opaque label (combat, social, exploration, other). No rules.
-- Participants are a snapshot of seated characters at open time.
-- ============================================================================

create table public.play_encounters (
  id              uuid primary key default gen_random_uuid(),
  play_session_id uuid not null references public.play_sessions (id) on delete cascade,
  campaign_id     uuid not null references public.campaigns (id) on delete cascade,
  name            text not null,
  kind            text not null,
  status          text not null default 'open',
  turn_state      text not null default 'setup',
  turn_index      integer,
  opened_at       timestamptz not null default now(),
  closed_at       timestamptz,
  opened_by       uuid not null references public.profiles (id) on delete cascade,
  constraint play_encounters_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint play_encounters_kind_valid
    check (kind in ('combat', 'social', 'exploration', 'other')),
  constraint play_encounters_status_valid
    check (status in ('open', 'closed')),
  constraint play_encounters_turn_state_valid
    check (turn_state in ('setup', 'running')),
  constraint play_encounters_turn_index_valid
    check (turn_index is null or turn_index >= 0),
  constraint play_encounters_closed_at_matches_status
    check (
      (status = 'open' and closed_at is null)
      or (status = 'closed' and closed_at is not null)
    )
);

comment on table public.play_encounters is
  'One scene inside a play session. turn_index is the current position once the order is running.';

create index play_encounters_session_idx
  on public.play_encounters (play_session_id, opened_at desc);

create index play_encounters_campaign_idx
  on public.play_encounters (campaign_id);

create unique index play_encounters_one_open_idx
  on public.play_encounters (play_session_id)
  where status = 'open';

create table public.play_encounter_participants (
  play_encounter_id uuid not null references public.play_encounters (id) on delete cascade,
  character_id      text not null references public.characters (id) on delete cascade,
  added_at          timestamptz not null default now(),
  primary key (play_encounter_id, character_id)
);

comment on table public.play_encounter_participants is
  'Characters placed in one encounter. Removing a row does not touch the campaign roster.';

create index play_encounter_participants_character_idx
  on public.play_encounter_participants (character_id);

alter table public.play_encounters enable row level security;
alter table public.play_encounter_participants enable row level security;

revoke all on table public.play_encounters from anon, authenticated;
revoke all on table public.play_encounter_participants from anon, authenticated;
grant select on table public.play_encounters to authenticated;
grant select on table public.play_encounter_participants to authenticated;

create policy "play_encounters_select_member"
  on public.play_encounters for select
  to authenticated
  using (
    public.is_campaign_owner(campaign_id)
    or public.is_campaign_member(campaign_id)
  );

create policy "play_encounter_participants_select_member"
  on public.play_encounter_participants for select
  to authenticated
  using (
    exists (
      select 1
        from public.play_encounters e
       where e.id = play_encounter_id
         and (
           public.is_campaign_owner(e.campaign_id)
           or public.is_campaign_member(e.campaign_id)
         )
    )
  );

-- ---------------------------------------------------------------------------
-- Closing a sitting also closes its open encounter and clears the pointer.
-- ---------------------------------------------------------------------------
create or replace function public.close_play_session(p_play_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.play_sessions%rowtype;
  v_closed timestamptz := now();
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

  perform public.play_require_owner(v_session.campaign_id);

  if v_session.status <> 'open' then
    raise exception 'play session is not open' using errcode = '22023';
  end if;

  update public.play_encounters
     set status = 'closed',
         closed_at = v_closed,
         turn_index = null
   where play_session_id = v_session.id
     and status = 'open';

  update public.play_sessions
     set status = 'closed',
         closed_at = v_closed
   where id = v_session.id;

  return jsonb_build_object(
    'play_session_id', v_session.id,
    'campaign_id', v_session.campaign_id,
    'name', v_session.name,
    'played_on', v_session.played_on,
    'status', 'closed',
    'closed_at', v_closed
  );
end;
$$;

create or replace function public.play_require_open_encounter(p_encounter_id uuid)
returns public.play_encounters
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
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

  perform public.play_require_owner(v_encounter.campaign_id);

  if v_encounter.status <> 'open' then
    raise exception 'encounter is not open' using errcode = '22023';
  end if;

  return v_encounter;
end;
$$;

revoke all on function public.play_require_open_encounter(uuid)
  from public, anon, authenticated;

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
  v_name text := btrim(coalesce(p_name, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_roster uuid;
  v_id uuid;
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

  perform public.play_require_owner(v_session.campaign_id);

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

  begin
    insert into public.play_encounters (
      play_session_id, campaign_id, name, kind, opened_by
    )
    values (v_session.id, v_session.campaign_id, v_name, v_kind, v_session.opened_by)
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
    'status', 'open'
  );
end;
$$;

comment on function public.open_play_encounter(uuid, text, text) is
  'Owner opens the single encounter of an open sitting and snapshots seated characters.';

revoke all on function public.open_play_encounter(uuid, text, text) from public, anon;
grant execute on function public.open_play_encounter(uuid, text, text) to authenticated;

create or replace function public.close_play_encounter(p_encounter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_closed timestamptz := now();
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);

  update public.play_encounters
     set status = 'closed',
         closed_at = v_closed,
         turn_index = null
   where id = v_encounter.id;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'play_session_id', v_encounter.play_session_id,
    'status', 'closed',
    'closed_at', v_closed
  );
end;
$$;

comment on function public.close_play_encounter(uuid) is
  'Owner closes the encounter and clears whose turn it is. Turn rows may remain.';

revoke all on function public.close_play_encounter(uuid) from public, anon;
grant execute on function public.close_play_encounter(uuid) to authenticated;

create or replace function public.remove_encounter_participant(
  p_encounter_id uuid,
  p_character_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  perform public.play_require_open_encounter(p_encounter_id);

  if p_character_id is null or btrim(p_character_id) = '' then
    raise exception 'invalid input: character id is required' using errcode = '22023';
  end if;

  delete from public.play_encounter_participants
   where play_encounter_id = p_encounter_id
     and character_id = btrim(p_character_id);
  get diagnostics v_deleted = row_count;

  if v_deleted = 0 then
    raise exception 'participant not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'play_encounter_id', p_encounter_id,
    'character_id', btrim(p_character_id),
    'removed', true
  );
end;
$$;

comment on function public.remove_encounter_participant(uuid, text) is
  'Owner takes a character out of the encounter. The campaign seat and the character stay.';

revoke all on function public.remove_encounter_participant(uuid, text) from public, anon;
grant execute on function public.remove_encounter_participant(uuid, text) to authenticated;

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
  'Owner returns a currently seated character to the open encounter.';

revoke all on function public.add_encounter_participant(uuid, text) from public, anon;
grant execute on function public.add_encounter_participant(uuid, text) to authenticated;

alter table public.play_encounters replica identity full;
alter table public.play_encounter_participants replica identity full;

do $$
declare
  v_table text;
begin
  if not exists (
    select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  foreach v_table in array array['play_encounters', 'play_encounter_participants']
  loop
    if not exists (
      select 1
      from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_table
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table
      );
    end if;
  end loop;
end;
$$;
