-- ============================================================================
-- Turn order belongs to the open encounter.
-- Members see the rows only after the owner starts the order.
-- Defeated combatants stay in the list and are skipped. Removed ones leave it.
-- ============================================================================

create table public.play_encounter_turns (
  play_encounter_id uuid not null references public.play_encounters (id) on delete cascade,
  position          integer not null,
  subject_kind      text not null,
  character_id      text references public.characters (id) on delete cascade,
  combatant_id      uuid references public.play_encounter_combatants (id) on delete cascade,
  primary key (play_encounter_id, position),
  constraint play_encounter_turns_position_valid
    check (position >= 0),
  constraint play_encounter_turns_subject_valid
    check (
      (
        subject_kind = 'character'
        and character_id is not null
        and combatant_id is null
      )
      or (
        subject_kind = 'combatant'
        and combatant_id is not null
        and character_id is null
      )
    )
);

comment on table public.play_encounter_turns is
  'Order of one encounter. position is the sort key; play_encounters.turn_index points at the acting position.';

create unique index play_encounter_turns_character_idx
  on public.play_encounter_turns (play_encounter_id, character_id)
  where character_id is not null;

create unique index play_encounter_turns_combatant_idx
  on public.play_encounter_turns (play_encounter_id, combatant_id)
  where combatant_id is not null;

alter table public.play_encounter_turns enable row level security;

revoke all on table public.play_encounter_turns from anon, authenticated;
grant select on table public.play_encounter_turns to authenticated;

create policy "play_encounter_turns_select"
  on public.play_encounter_turns for select
  to authenticated
  using (
    exists (
      select 1
        from public.play_encounters e
       where e.id = play_encounter_id
         and (
           public.is_campaign_owner(e.campaign_id)
           or (
             public.is_campaign_member(e.campaign_id)
             and e.status = 'open'
             and e.turn_state = 'running'
           )
         )
    )
  );

-- ---------------------------------------------------------------------------
-- Internal order helpers. Not callable by API roles.
-- ---------------------------------------------------------------------------
create or replace function public.play_turn_position_eligible(
  p_encounter_id uuid,
  p_position integer
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.play_encounter_turns t
     where t.play_encounter_id = p_encounter_id
       and t.position = p_position
       and (
         (
           t.subject_kind = 'character'
           and exists (
             select 1
               from public.play_encounter_participants p
              where p.play_encounter_id = t.play_encounter_id
                and p.character_id = t.character_id
           )
         )
         or (
           t.subject_kind = 'combatant'
           and exists (
             select 1
               from public.play_encounter_combatants c
              where c.id = t.combatant_id
                and c.status = 'up'
           )
         )
       )
  );
$$;

create or replace function public.play_next_turn_position(
  p_encounter_id uuid,
  p_from integer,
  p_step integer
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_positions integer[];
  v_eligible integer[] := array[]::integer[];
  v_pos integer;
  v_i integer;
  v_n integer;
begin
  select array_agg(t.position order by t.position)
    into v_positions
    from public.play_encounter_turns t
   where t.play_encounter_id = p_encounter_id;

  if v_positions is null then
    return null;
  end if;

  foreach v_pos in array v_positions loop
    if public.play_turn_position_eligible(p_encounter_id, v_pos) then
      v_eligible := v_eligible || v_pos;
    end if;
  end loop;

  v_n := coalesce(cardinality(v_eligible), 0);
  if v_n = 0 then
    return null;
  end if;
  if p_from is null then
    return v_eligible[1];
  end if;

  if p_step < 0 then
    for v_i in reverse v_n..1 loop
      if v_eligible[v_i] < p_from then
        return v_eligible[v_i];
      end if;
    end loop;
    return v_eligible[v_n];
  end if;

  for v_i in 1..v_n loop
    if v_eligible[v_i] > p_from then
      return v_eligible[v_i];
    end if;
  end loop;
  return v_eligible[1];
end;
$$;

create or replace function public.play_fix_index_after_drop(
  p_encounter_id uuid,
  p_position integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_index integer;
  v_state text;
begin
  if p_position is null then
    return;
  end if;

  select turn_index, turn_state
    into v_index, v_state
    from public.play_encounters
   where id = p_encounter_id;

  if v_state = 'running' and v_index is not distinct from p_position then
    update public.play_encounters
       set turn_index = public.play_next_turn_position(p_encounter_id, p_position, 1)
     where id = p_encounter_id;
  end if;
end;
$$;

create or replace function public.play_append_turn(
  p_encounter_id uuid,
  p_kind text,
  p_character_id text,
  p_combatant_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position integer;
begin
  if current_setting('rpv.play_reordering', true) = '1' then
    return;
  end if;
  if not exists (
    select 1
      from public.play_encounter_turns t
     where t.play_encounter_id = p_encounter_id
  ) then
    return;
  end if;

  select coalesce(max(t.position), -1) + 1
    into v_position
    from public.play_encounter_turns t
   where t.play_encounter_id = p_encounter_id;

  insert into public.play_encounter_turns (
    play_encounter_id, position, subject_kind, character_id, combatant_id
  )
  values (p_encounter_id, v_position, p_kind, p_character_id, p_combatant_id);
end;
$$;

revoke all on function public.play_turn_position_eligible(uuid, integer)
  from public, anon, authenticated;
revoke all on function public.play_next_turn_position(uuid, integer, integer)
  from public, anon, authenticated;
revoke all on function public.play_fix_index_after_drop(uuid, integer)
  from public, anon, authenticated;
revoke all on function public.play_append_turn(uuid, text, text, uuid)
  from public, anon, authenticated;

-- Keep the order in step with who is actually in the encounter.
create or replace function public.play_encounter_turns_on_participant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position integer;
begin
  if tg_op = 'DELETE' then
    if current_setting('rpv.play_reordering', true) = '1' then
      return old;
    end if;
    select t.position into v_position
      from public.play_encounter_turns t
     where t.play_encounter_id = old.play_encounter_id
       and t.character_id = old.character_id;
    delete from public.play_encounter_turns t
     where t.play_encounter_id = old.play_encounter_id
       and t.character_id = old.character_id;
    perform public.play_fix_index_after_drop(old.play_encounter_id, v_position);
    return old;
  end if;

  perform public.play_append_turn(
    new.play_encounter_id, 'character', new.character_id, null
  );
  return new;
end;
$$;

create trigger play_encounter_participants_turns
  after insert or delete on public.play_encounter_participants
  for each row execute function public.play_encounter_turns_on_participant();

create or replace function public.play_encounter_turns_on_combatant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position integer;
  v_index integer;
begin
  if current_setting('rpv.play_reordering', true) = '1' then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then
    perform public.play_append_turn(
      new.play_encounter_id, 'combatant', null, new.id
    );
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'removed' then
    select t.position into v_position
      from public.play_encounter_turns t
     where t.play_encounter_id = new.play_encounter_id
       and t.combatant_id = new.id;
    delete from public.play_encounter_turns t
     where t.play_encounter_id = new.play_encounter_id
       and t.combatant_id = new.id;
    perform public.play_fix_index_after_drop(new.play_encounter_id, v_position);
    return new;
  end if;

  if new.status = 'defeated' then
    select t.position, e.turn_index
      into v_position, v_index
      from public.play_encounter_turns t
      join public.play_encounters e on e.id = t.play_encounter_id
     where t.play_encounter_id = new.play_encounter_id
       and t.combatant_id = new.id;
    if v_position is not null and v_position is not distinct from v_index then
      update public.play_encounters
         set turn_index = public.play_next_turn_position(
           new.play_encounter_id, v_position, 1
         )
       where id = new.play_encounter_id
         and turn_state = 'running';
    end if;
  end if;

  return new;
end;
$$;

create trigger play_encounter_combatants_turns
  after insert or update of status on public.play_encounter_combatants
  for each row execute function public.play_encounter_turns_on_combatant();

-- ---------------------------------------------------------------------------
-- Replace the order, keeping the acting subject when the order is running.
-- The set must be exactly the characters in the encounter plus combatants
-- that have not been removed.
-- ---------------------------------------------------------------------------
create or replace function public.set_encounter_order(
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
  v_index integer := 0;
  v_current_kind text;
  v_current_character text;
  v_current_combatant uuid;
  v_new_index integer;
  v_expected_characters text[];
  v_expected_combatants uuid[];
  v_got_characters text[] := array[]::text[];
  v_got_combatants uuid[] := array[]::uuid[];
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'invalid input: entries' using errcode = '22023';
  end if;

  select coalesce(array_agg(p.character_id order by p.character_id), array[]::text[])
    into v_expected_characters
    from public.play_encounter_participants p
   where p.play_encounter_id = v_encounter.id;

  select coalesce(array_agg(c.id order by c.id), array[]::uuid[])
    into v_expected_combatants
    from public.play_encounter_combatants c
   where c.play_encounter_id = v_encounter.id
     and c.status <> 'removed';

  for v_entry in
    select value from jsonb_array_elements(p_entries)
  loop
    v_kind := v_entry ->> 'kind';
    v_id := v_entry ->> 'id';
    if v_kind = 'character' then
      if v_id is null or v_id = any (v_got_characters) then
        raise exception 'invalid input: entries' using errcode = '22023';
      end if;
      v_got_characters := v_got_characters || v_id;
    elsif v_kind = 'combatant' then
      if v_id is null or v_id::uuid = any (v_got_combatants) then
        raise exception 'invalid input: entries' using errcode = '22023';
      end if;
      v_got_combatants := v_got_combatants || v_id::uuid;
    else
      raise exception 'invalid input: entries' using errcode = '22023';
    end if;
  end loop;

  if v_got_characters is distinct from v_expected_characters
     or v_got_combatants is distinct from v_expected_combatants then
    -- Compare as sorted sets. array_agg above is ordered; the payload is not.
    select coalesce(array_agg(x order by x), array[]::text[])
      into v_got_characters
      from unnest(v_got_characters) as x;
    select coalesce(array_agg(x order by x), array[]::uuid[])
      into v_got_combatants
      from unnest(v_got_combatants) as x;
  end if;

  if v_got_characters is distinct from v_expected_characters
     or v_got_combatants is distinct from v_expected_combatants then
    raise exception 'turn order must include everyone in the encounter'
      using errcode = '22023';
  end if;

  if v_encounter.turn_state = 'running' and v_encounter.turn_index is not null then
    select t.subject_kind, t.character_id, t.combatant_id
      into v_current_kind, v_current_character, v_current_combatant
      from public.play_encounter_turns t
     where t.play_encounter_id = v_encounter.id
       and t.position = v_encounter.turn_index;
  end if;

  perform set_config('rpv.play_reordering', '1', true);
  delete from public.play_encounter_turns
   where play_encounter_id = v_encounter.id;

  v_index := 0;
  for v_entry in
    select value from jsonb_array_elements(p_entries)
  loop
    v_kind := v_entry ->> 'kind';
    v_id := v_entry ->> 'id';
    if v_kind = 'character' then
      insert into public.play_encounter_turns (
        play_encounter_id, position, subject_kind, character_id
      )
      values (v_encounter.id, v_index, 'character', v_id);
    else
      insert into public.play_encounter_turns (
        play_encounter_id, position, subject_kind, combatant_id
      )
      values (v_encounter.id, v_index, 'combatant', v_id::uuid);
    end if;
    v_index := v_index + 1;
  end loop;
  perform set_config('rpv.play_reordering', '0', true);

  if v_encounter.turn_state = 'running' then
    select t.position into v_new_index
      from public.play_encounter_turns t
     where t.play_encounter_id = v_encounter.id
       and (
         (v_current_kind = 'character' and t.character_id = v_current_character)
         or (v_current_kind = 'combatant' and t.combatant_id = v_current_combatant)
       );
    if v_new_index is null then
      v_new_index := public.play_next_turn_position(v_encounter.id, null, 1);
    end if;
    update public.play_encounters
       set turn_index = v_new_index
     where id = v_encounter.id;
  end if;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'count', v_index
  );
end;
$$;

comment on function public.set_encounter_order(uuid, jsonb) is
  'Owner replaces the order. While running, the same subject keeps the turn.';

revoke all on function public.set_encounter_order(uuid, jsonb) from public, anon;
grant execute on function public.set_encounter_order(uuid, jsonb) to authenticated;

create or replace function public.play_seed_turn_order(p_encounter_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position integer := 0;
  v_character text;
  v_combatant uuid;
  v_kept jsonb := '[]'::jsonb;
  v_entry jsonb;
begin
  perform set_config('rpv.play_reordering', '1', true);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'kind', t.subject_kind,
        'character_id', t.character_id,
        'combatant_id', t.combatant_id
      )
      order by t.position
    ),
    '[]'::jsonb
  )
    into v_kept
    from public.play_encounter_turns t
   where t.play_encounter_id = p_encounter_id
     and (
       (
         t.subject_kind = 'character'
         and exists (
           select 1
             from public.play_encounter_participants p
            where p.play_encounter_id = p_encounter_id
              and p.character_id = t.character_id
         )
       )
       or (
         t.subject_kind = 'combatant'
         and exists (
           select 1
             from public.play_encounter_combatants c
            where c.id = t.combatant_id
              and c.play_encounter_id = p_encounter_id
              and c.status <> 'removed'
         )
       )
     );

  delete from public.play_encounter_turns
   where play_encounter_id = p_encounter_id;

  for v_entry in
    select value from jsonb_array_elements(v_kept)
  loop
    insert into public.play_encounter_turns (
      play_encounter_id, position, subject_kind, character_id, combatant_id
    )
    values (
      p_encounter_id,
      v_position,
      v_entry ->> 'kind',
      nullif(v_entry ->> 'character_id', ''),
      nullif(v_entry ->> 'combatant_id', '')::uuid
    );
    v_position := v_position + 1;
  end loop;

  for v_character in
    select p.character_id
      from public.play_encounter_participants p
      join public.characters c on c.id = p.character_id
     where p.play_encounter_id = p_encounter_id
       and not exists (
         select 1
           from public.play_encounter_turns t
          where t.play_encounter_id = p_encounter_id
            and t.character_id = p.character_id
       )
     order by c.name, p.character_id
  loop
    insert into public.play_encounter_turns (
      play_encounter_id, position, subject_kind, character_id
    )
    values (p_encounter_id, v_position, 'character', v_character);
    v_position := v_position + 1;
  end loop;

  for v_combatant in
    select c.id
      from public.play_encounter_combatants c
     where c.play_encounter_id = p_encounter_id
       and c.status <> 'removed'
       and not exists (
         select 1
           from public.play_encounter_turns t
          where t.play_encounter_id = p_encounter_id
            and t.combatant_id = c.id
       )
     order by c.created_at, c.id
  loop
    insert into public.play_encounter_turns (
      play_encounter_id, position, subject_kind, combatant_id
    )
    values (p_encounter_id, v_position, 'combatant', v_combatant);
    v_position := v_position + 1;
  end loop;

  perform set_config('rpv.play_reordering', '0', true);
end;
$$;

revoke all on function public.play_seed_turn_order(uuid) from public, anon, authenticated;

create or replace function public.start_encounter_turns(p_encounter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_index integer;
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);

  if v_encounter.turn_state = 'running' then
    return jsonb_build_object(
      'play_encounter_id', v_encounter.id,
      'turn_state', 'running',
      'turn_index', v_encounter.turn_index
    );
  end if;

  perform public.play_seed_turn_order(v_encounter.id);
  v_index := public.play_next_turn_position(v_encounter.id, null, 1);

  update public.play_encounters
     set turn_state = 'running',
         turn_index = v_index
   where id = v_encounter.id;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'turn_state', 'running',
    'turn_index', v_index
  );
end;
$$;

comment on function public.start_encounter_turns(uuid) is
  'Owner starts the order. Until then members cannot read whose turn it is.';

revoke all on function public.start_encounter_turns(uuid) from public, anon;
grant execute on function public.start_encounter_turns(uuid) to authenticated;

create or replace function public.advance_encounter_turn(p_encounter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_index integer;
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);
  if v_encounter.turn_state <> 'running' then
    raise exception 'turn order has not started' using errcode = '22023';
  end if;

  v_index := public.play_next_turn_position(
    v_encounter.id, v_encounter.turn_index, 1
  );

  update public.play_encounters
     set turn_index = v_index
   where id = v_encounter.id;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'turn_index', v_index
  );
end;
$$;

revoke all on function public.advance_encounter_turn(uuid) from public, anon;
grant execute on function public.advance_encounter_turn(uuid) to authenticated;

create or replace function public.rewind_encounter_turn(p_encounter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_index integer;
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);
  if v_encounter.turn_state <> 'running' then
    raise exception 'turn order has not started' using errcode = '22023';
  end if;

  v_index := public.play_next_turn_position(
    v_encounter.id, v_encounter.turn_index, -1
  );

  update public.play_encounters
     set turn_index = v_index
   where id = v_encounter.id;

  return jsonb_build_object(
    'play_encounter_id', v_encounter.id,
    'turn_index', v_index
  );
end;
$$;

revoke all on function public.rewind_encounter_turn(uuid) from public, anon;
grant execute on function public.rewind_encounter_turn(uuid) to authenticated;

alter table public.play_encounter_turns replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'play_encounter_turns'
  ) then
    alter publication supabase_realtime add table public.play_encounter_turns;
  end if;
end;
$$;
