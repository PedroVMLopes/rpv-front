-- ============================================================================
-- Encounter combatants exist only inside one encounter.
-- They are not characters, have no owner, and never enter a library.
-- Name, exact hit points, and the note are readable by every campaign member.
-- ============================================================================

create table public.play_encounter_combatants (
  id                uuid primary key default gen_random_uuid(),
  play_encounter_id uuid not null references public.play_encounters (id) on delete cascade,
  name              text not null,
  hp                integer not null,
  max_hp            integer not null,
  note              text not null default '',
  status            text not null default 'up',
  created_at        timestamptz not null default now(),
  constraint play_encounter_combatants_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint play_encounter_combatants_hp_valid
    check (hp >= 0 and hp <= max_hp),
  constraint play_encounter_combatants_max_hp_valid
    check (max_hp >= 1 and max_hp <= 100000),
  constraint play_encounter_combatants_note_len
    check (char_length(note) <= 2000),
  constraint play_encounter_combatants_status_valid
    check (status in ('up', 'defeated', 'removed'))
);

comment on table public.play_encounter_combatants is
  'Combatants that exist only for one encounter. Defeat and removal do not delete characters.';

create index play_encounter_combatants_encounter_idx
  on public.play_encounter_combatants (play_encounter_id, created_at);

alter table public.play_encounter_combatants enable row level security;

revoke all on table public.play_encounter_combatants from anon, authenticated;
grant select on table public.play_encounter_combatants to authenticated;

create policy "play_encounter_combatants_select_member"
  on public.play_encounter_combatants for select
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

create or replace function public.add_encounter_combatant(
  p_encounter_id uuid,
  p_name text,
  p_max_hp integer,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_encounter public.play_encounters%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_note text := coalesce(p_note, '');
  v_id uuid;
begin
  v_encounter := public.play_require_open_encounter(p_encounter_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if p_max_hp is null or p_max_hp < 1 or p_max_hp > 100000 then
    raise exception 'invalid input: max hp' using errcode = '22023';
  end if;
  if char_length(v_note) > 2000 then
    raise exception 'invalid input: note' using errcode = '22023';
  end if;

  insert into public.play_encounter_combatants (
    play_encounter_id, name, hp, max_hp, note
  )
  values (v_encounter.id, v_name, p_max_hp, p_max_hp, v_note)
  returning id into v_id;

  return jsonb_build_object(
    'combatant_id', v_id,
    'play_encounter_id', v_encounter.id,
    'name', v_name,
    'hp', p_max_hp,
    'max_hp', p_max_hp,
    'note', v_note,
    'status', 'up'
  );
end;
$$;

comment on function public.add_encounter_combatant(uuid, text, integer, text) is
  'Owner adds a combatant that exists only in this encounter.';

revoke all on function public.add_encounter_combatant(uuid, text, integer, text)
  from public, anon;
grant execute on function public.add_encounter_combatant(uuid, text, integer, text)
  to authenticated;

create or replace function public.set_combatant_hp(
  p_combatant_id uuid,
  p_hp integer
)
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

  if not found or v_row.status = 'removed' then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  perform public.play_require_open_encounter(v_row.play_encounter_id);

  if p_hp is null or p_hp < 0 or p_hp > v_row.max_hp then
    raise exception 'invalid input: hp' using errcode = '22023';
  end if;

  update public.play_encounter_combatants
     set hp = p_hp
   where id = v_row.id;

  return jsonb_build_object(
    'combatant_id', v_row.id,
    'hp', p_hp,
    'max_hp', v_row.max_hp,
    'status', v_row.status
  );
end;
$$;

revoke all on function public.set_combatant_hp(uuid, integer) from public, anon;
grant execute on function public.set_combatant_hp(uuid, integer) to authenticated;

create or replace function public.set_combatant_note(
  p_combatant_id uuid,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.play_encounter_combatants%rowtype;
  v_note text := coalesce(p_note, '');
begin
  if p_combatant_id is null then
    raise exception 'invalid input: combatant id is required' using errcode = '22023';
  end if;

  select * into v_row
    from public.play_encounter_combatants c
   where c.id = p_combatant_id;

  if not found or v_row.status = 'removed' then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  perform public.play_require_open_encounter(v_row.play_encounter_id);

  if char_length(v_note) > 2000 then
    raise exception 'invalid input: note' using errcode = '22023';
  end if;

  update public.play_encounter_combatants
     set note = v_note
   where id = v_row.id;

  return jsonb_build_object(
    'combatant_id', v_row.id,
    'note', v_note
  );
end;
$$;

revoke all on function public.set_combatant_note(uuid, text) from public, anon;
grant execute on function public.set_combatant_note(uuid, text) to authenticated;

create or replace function public.defeat_encounter_combatant(p_combatant_id uuid)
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

  if not found or v_row.status = 'removed' then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  perform public.play_require_open_encounter(v_row.play_encounter_id);

  update public.play_encounter_combatants
     set status = 'defeated'
   where id = v_row.id;

  return jsonb_build_object(
    'combatant_id', v_row.id,
    'status', 'defeated',
    'hp', v_row.hp
  );
end;
$$;

comment on function public.defeat_encounter_combatant(uuid) is
  'Marks a combatant defeated. The row and its hit points stay. No character is deleted.';

revoke all on function public.defeat_encounter_combatant(uuid) from public, anon;
grant execute on function public.defeat_encounter_combatant(uuid) to authenticated;

create or replace function public.remove_encounter_combatant(p_combatant_id uuid)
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

  if not found or v_row.status = 'removed' then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  perform public.play_require_open_encounter(v_row.play_encounter_id);

  update public.play_encounter_combatants
     set status = 'removed'
   where id = v_row.id;

  return jsonb_build_object(
    'combatant_id', v_row.id,
    'status', 'removed'
  );
end;
$$;

comment on function public.remove_encounter_combatant(uuid) is
  'Takes a combatant out of the encounter. Does not delete a player character.';

revoke all on function public.remove_encounter_combatant(uuid) from public, anon;
grant execute on function public.remove_encounter_combatant(uuid) to authenticated;

alter table public.play_encounter_combatants replica identity full;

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
      and tablename = 'play_encounter_combatants'
  ) then
    alter publication supabase_realtime add table public.play_encounter_combatants;
  end if;
end;
$$;
