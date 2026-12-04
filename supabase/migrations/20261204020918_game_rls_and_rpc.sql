-- ============================================================================
-- P0 Etapa 1 / Migration 2: RLS for the game tables + apply_game_event RPC
--
-- Security model:
--   * RLS enabled on all 8 new tables; `anon` gets nothing; `authenticated`
--     gets least-privilege DML. Exactly ONE permissive policy per
--     (table, command, role), and `auth.uid()` is always wrapped in
--     `(select auth.uid())` so it is evaluated once per statement.
--   * Cycle-free SECURITY DEFINER boolean helpers (is_*_gm, can_*_character)
--     return booleans for the *calling* user only: EXECUTE is revoked from
--     public/anon, `search_path` is locked to '' and `auth.uid()` must be
--     non-null before any lookup.
--   * `game_events` is read-only for clients. Every write goes through
--     `public.apply_game_event` (SECURITY DEFINER): authorization,
--     idempotency, optimistic note concurrency and state projection happen
--     in one transaction.
--   * No RPG rules: the RPC only applies generic, data-described state
--     transitions. Maxima, caps and system constants arrive in the event
--     payload (computed client-side from content); nothing derived is stored.
--
-- Known design choices (documented because they matter for privacy):
--   * Note events never leak private / gm note bodies: the RPC stamps
--     `payload.serverNoteVisibility` (the most restrictive visibility
--     involved) and the game_events SELECT policy enforces it.
--   * `snapshot.notes` inside CHARACTER_CREATED / CHARACTER_BUILD_UPDATED is
--     reduced to its `party` notes before the event is stored, for the same
--     reason (the authoritative copy lives in `character_notes`).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Cycle-free boolean helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_session_gm(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and (
       exists (
         select 1
         from public.session_members sm
         where sm.session_id = p_session_id
           and sm.user_id = (select auth.uid())
           and sm.role = 'gm'
       )
       or exists (
         select 1
         from public.sessions s
         join public.campaigns c on c.id = s.campaign_id
         where s.id = p_session_id
           and c.owner_id = (select auth.uid())
       )
     );
$$;

create or replace function public.is_campaign_gm(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and (
       exists (
         select 1
         from public.campaigns c
         where c.id = p_campaign_id
           and c.owner_id = (select auth.uid())
       )
       or exists (
         select 1
         from public.session_members sm
         join public.sessions s on s.id = sm.session_id
         where s.campaign_id = p_campaign_id
           and sm.user_id = (select auth.uid())
           and sm.role = 'gm'
       )
     );
$$;

create or replace function public.is_character_owner(p_character_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
       from public.characters c
       where c.id = p_character_id
         and c.owner_id = (select auth.uid())
     );
$$;

-- Is `p_user_id` the owner of the character? Used to stop a campaign owner
-- from attaching someone else's character to a session roster (which would
-- otherwise grant GM access to it through session_members.character_id).
create or replace function public.character_owned_by(
  p_character_id text,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
       from public.characters c
       where c.id = p_character_id
         and c.owner_id = p_user_id
     );
$$;

create or replace function public.is_character_gm(p_character_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
       from public.characters c
       where c.id = p_character_id
         and (
           (c.campaign_id is not null and public.is_campaign_gm(c.campaign_id))
           or exists (
             select 1
             from public.character_session_state st
             where st.character_id = c.id
               and st.session_id is not null
               and public.is_session_gm(st.session_id)
           )
           or exists (
             select 1
             from public.session_members sm
             where sm.character_id = c.id
               and public.is_session_gm(sm.session_id)
           )
         )
     );
$$;

create or replace function public.can_read_character(p_character_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and (
       public.is_character_owner(p_character_id)
       or public.is_character_gm(p_character_id)
       or exists (
         select 1
         from public.characters c
         where c.id = p_character_id
           and c.campaign_id is not null
           and public.is_campaign_member(c.campaign_id)
       )
       or exists (
         select 1
         from public.character_session_state st
         where st.character_id = p_character_id
           and st.session_id is not null
           and public.is_session_member(st.session_id)
       )
       or exists (
         select 1
         from public.session_members sm
         where sm.character_id = p_character_id
           and public.is_session_member(sm.session_id)
       )
     );
$$;

create or replace function public.can_mutate_character_session(p_character_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and (
       public.is_character_owner(p_character_id)
       or public.is_character_gm(p_character_id)
     );
$$;

revoke all on function public.is_session_gm(uuid) from public, anon, authenticated;
revoke all on function public.is_campaign_gm(uuid) from public, anon, authenticated;
revoke all on function public.is_character_owner(text) from public, anon, authenticated;
revoke all on function public.character_owned_by(text, uuid) from public, anon, authenticated;
revoke all on function public.is_character_gm(text) from public, anon, authenticated;
revoke all on function public.can_read_character(text) from public, anon, authenticated;
revoke all on function public.can_mutate_character_session(text) from public, anon, authenticated;

grant execute on function public.is_session_gm(uuid) to authenticated;
grant execute on function public.is_campaign_gm(uuid) to authenticated;
grant execute on function public.is_character_owner(text) to authenticated;
grant execute on function public.character_owned_by(text, uuid) to authenticated;
grant execute on function public.is_character_gm(text) to authenticated;
grant execute on function public.can_read_character(text) to authenticated;
grant execute on function public.can_mutate_character_session(text) to authenticated;

-- ---------------------------------------------------------------------------
-- session_members: a roster entry may only point at a character owned by
-- that same member. (Replaces the Etapa -1 insert/update policies.)
-- ---------------------------------------------------------------------------
drop policy "session_members_insert_campaign_owner" on public.session_members;
drop policy "session_members_update_campaign_owner" on public.session_members;

create policy "session_members_insert_campaign_owner"
  on public.session_members for insert
  to authenticated
  with check (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
    and (
      character_id is null
      or public.character_owned_by(character_id, user_id)
    )
  );

create policy "session_members_update_campaign_owner"
  on public.session_members for update
  to authenticated
  using (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
  )
  with check (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
    and (
      character_id is null
      or public.character_owned_by(character_id, user_id)
    )
  );

-- ---------------------------------------------------------------------------
-- RLS: characters
-- ---------------------------------------------------------------------------
alter table public.characters enable row level security;

revoke all on table public.characters from anon, authenticated;
grant select, insert, update on table public.characters to authenticated;

create policy "characters_select_owner_or_readable"
  on public.characters for select
  to authenticated
  using (
    owner_id = (select auth.uid())
    or public.can_read_character(id)
  );

create policy "characters_insert_owner"
  on public.characters for insert
  to authenticated
  with check (
    owner_id = (select auth.uid())
    and (
      campaign_id is null
      or public.is_campaign_owner(campaign_id)
      or public.is_campaign_member(campaign_id)
    )
  );

create policy "characters_update_owner"
  on public.characters for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and (
      campaign_id is null
      or public.is_campaign_owner(campaign_id)
      or public.is_campaign_member(campaign_id)
    )
  );

-- ---------------------------------------------------------------------------
-- RLS: character_inventory
-- ---------------------------------------------------------------------------
alter table public.character_inventory enable row level security;

revoke all on table public.character_inventory from anon, authenticated;
grant select, insert, update on table public.character_inventory to authenticated;

create policy "character_inventory_select_readable"
  on public.character_inventory for select
  to authenticated
  using (public.can_read_character(character_id));

create policy "character_inventory_insert_mutator"
  on public.character_inventory for insert
  to authenticated
  with check (public.can_mutate_character_session(character_id));

create policy "character_inventory_update_mutator"
  on public.character_inventory for update
  to authenticated
  using (public.can_mutate_character_session(character_id))
  with check (public.can_mutate_character_session(character_id));

-- ---------------------------------------------------------------------------
-- RLS: character_session_state
-- ---------------------------------------------------------------------------
alter table public.character_session_state enable row level security;

revoke all on table public.character_session_state from anon, authenticated;
grant select, insert, update on table public.character_session_state to authenticated;

create policy "character_session_state_select_readable"
  on public.character_session_state for select
  to authenticated
  using (public.can_read_character(character_id));

create policy "character_session_state_insert_mutator"
  on public.character_session_state for insert
  to authenticated
  with check (
    public.can_mutate_character_session(character_id)
    and (
      session_id is null
      or public.is_session_member(session_id)
      or public.is_session_gm(session_id)
    )
  );

create policy "character_session_state_update_mutator"
  on public.character_session_state for update
  to authenticated
  using (public.can_mutate_character_session(character_id))
  with check (
    public.can_mutate_character_session(character_id)
    and (
      session_id is null
      or public.is_session_member(session_id)
      or public.is_session_gm(session_id)
    )
  );

-- ---------------------------------------------------------------------------
-- RLS: character_resources
-- ---------------------------------------------------------------------------
alter table public.character_resources enable row level security;

revoke all on table public.character_resources from anon, authenticated;
grant select, insert, update, delete on table public.character_resources to authenticated;

create policy "character_resources_select_readable"
  on public.character_resources for select
  to authenticated
  using (public.can_read_character(character_id));

create policy "character_resources_insert_mutator"
  on public.character_resources for insert
  to authenticated
  with check (public.can_mutate_character_session(character_id));

create policy "character_resources_update_mutator"
  on public.character_resources for update
  to authenticated
  using (public.can_mutate_character_session(character_id))
  with check (public.can_mutate_character_session(character_id));

create policy "character_resources_delete_mutator"
  on public.character_resources for delete
  to authenticated
  using (public.can_mutate_character_session(character_id));

-- ---------------------------------------------------------------------------
-- RLS: character_conditions
-- ---------------------------------------------------------------------------
alter table public.character_conditions enable row level security;

revoke all on table public.character_conditions from anon, authenticated;
grant select, insert, update, delete on table public.character_conditions to authenticated;

create policy "character_conditions_select_readable"
  on public.character_conditions for select
  to authenticated
  using (public.can_read_character(character_id));

create policy "character_conditions_insert_mutator"
  on public.character_conditions for insert
  to authenticated
  with check (
    public.can_mutate_character_session(character_id)
    and (applied_by is null or applied_by = (select auth.uid()))
  );

create policy "character_conditions_update_mutator"
  on public.character_conditions for update
  to authenticated
  using (public.can_mutate_character_session(character_id))
  with check (
    public.can_mutate_character_session(character_id)
    and (applied_by is null or applied_by = (select auth.uid()))
  );

create policy "character_conditions_delete_mutator"
  on public.character_conditions for delete
  to authenticated
  using (public.can_mutate_character_session(character_id));

-- ---------------------------------------------------------------------------
-- RLS: character_notes
--   private -> author only; party -> everyone who can read the character;
--   gm -> author + GMs of the character.
-- RLS cannot compare OLD/NEW, so a trigger keeps (character_id, id,
-- author_id) immutable: nobody can hijack authorship of a shared note.
-- ---------------------------------------------------------------------------
alter table public.character_notes enable row level security;

revoke all on table public.character_notes from anon, authenticated;
grant select, insert, update on table public.character_notes to authenticated;

create policy "character_notes_select_visible"
  on public.character_notes for select
  to authenticated
  using (
    public.can_read_character(character_id)
    and (
      visibility = 'party'
      or (visibility = 'private' and author_id = (select auth.uid()))
      or (
        visibility = 'gm'
        and (
          author_id = (select auth.uid())
          or public.is_character_gm(character_id)
        )
      )
    )
  );

create policy "character_notes_insert_author"
  on public.character_notes for insert
  to authenticated
  with check (
    author_id = (select auth.uid())
    and public.can_mutate_character_session(character_id)
  );

create policy "character_notes_update_editor"
  on public.character_notes for update
  to authenticated
  using (
    public.can_mutate_character_session(character_id)
    and (
      author_id = (select auth.uid())
      or visibility = 'party'
      or (visibility = 'gm' and public.is_character_gm(character_id))
    )
  )
  with check (
    public.can_mutate_character_session(character_id)
    and (
      author_id = (select auth.uid())
      or visibility = 'party'
      or (visibility = 'gm' and public.is_character_gm(character_id))
    )
  );

create or replace function public.character_notes_guard_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.character_id is distinct from old.character_id
     or new.id is distinct from old.id
     or new.author_id is distinct from old.author_id then
    raise exception 'character note identity (character_id, id, author_id) is immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger character_notes_guard_identity
  before update on public.character_notes
  for each row execute function public.character_notes_guard_identity();

-- ---------------------------------------------------------------------------
-- RLS: game_events (SELECT only; writes via apply_game_event)
-- Note events (and note-targeting undos) are only visible to the actor, to
-- everyone who can read the character when the server-stamped effective
-- visibility is 'party', or to the character's GMs when it is 'gm'.
-- A note event without the stamp is treated as private.
-- ---------------------------------------------------------------------------
alter table public.game_events enable row level security;

revoke all on table public.game_events from anon, authenticated;
grant select on table public.game_events to authenticated;

create policy "game_events_select_readable"
  on public.game_events for select
  to authenticated
  using (
    public.can_read_character(character_id)
    and (
      (
        event_type not in ('NOTE_UPSERTED', 'NOTE_DELETED')
        and not (
          event_type = 'UNDO_APPLIED'
          and payload #>> '{inversePatch,kind}' = 'note'
        )
      )
      or actor_id = (select auth.uid())
      or payload ->> 'serverNoteVisibility' = 'party'
      or (
        payload ->> 'serverNoteVisibility' = 'gm'
        and public.is_character_gm(character_id)
      )
    )
  );

-- ---------------------------------------------------------------------------
-- RLS: roll_log (SELECT + direct INSERT by the actor)
-- ---------------------------------------------------------------------------
alter table public.roll_log enable row level security;

revoke all on table public.roll_log from anon, authenticated;
grant select, insert on table public.roll_log to authenticated;

create policy "roll_log_select_visible"
  on public.roll_log for select
  to authenticated
  using (
    (
      actor_id = (select auth.uid())
      or (character_id is not null and public.can_read_character(character_id))
      or (
        session_id is not null
        and (public.is_session_member(session_id) or public.is_session_gm(session_id))
      )
      or (
        campaign_id is not null
        and (public.is_campaign_member(campaign_id) or public.is_campaign_gm(campaign_id))
      )
    )
    and (
      visibility = 'party'
      or (visibility = 'private' and actor_id = (select auth.uid()))
      or (
        visibility = 'gm'
        and (
          actor_id = (select auth.uid())
          or (character_id is not null and public.is_character_gm(character_id))
          or (session_id is not null and public.is_session_gm(session_id))
          or (campaign_id is not null and public.is_campaign_gm(campaign_id))
        )
      )
    )
  );

create policy "roll_log_insert_actor"
  on public.roll_log for insert
  to authenticated
  with check (
    actor_id = (select auth.uid())
    and (character_id is null or public.can_mutate_character_session(character_id))
    and (
      session_id is null
      or public.is_session_member(session_id)
      or public.is_session_gm(session_id)
    )
    and (
      campaign_id is null
      or public.is_campaign_member(campaign_id)
      or public.is_campaign_gm(campaign_id)
    )
  );

-- ============================================================================
-- Internal helpers for apply_game_event (not callable by API roles; they are
-- invoked from the SECURITY DEFINER RPC, which runs as the function owner).
-- ============================================================================

create or replace function public.game_num(j jsonb)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(j) = 'number' then (j #>> '{}')::numeric end;
$$;

create or replace function public.game_bool(j jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(j) = 'boolean' then (j #>> '{}')::boolean end;
$$;

create or replace function public.game_req_num(j jsonb, p_label text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(j) is distinct from 'number' then
    raise exception 'invalid payload: % must be a number', p_label
      using errcode = '22023';
  end if;
  return (j #>> '{}')::numeric;
end;
$$;

-- Length of the death-save pip track (successes / failures). Mirrors the
-- client vitality helper; the only fixed threshold used by the RPC.
create or replace function public.game_death_save_pips()
returns integer
language sql
immutable
set search_path = ''
as $$ select 3; $$;

create or replace function public.game_sanitize_death_saves(j jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(j) is distinct from 'object' then null
    else (
      select case
               when t.s = 0 and t.f = 0 then null
               else jsonb_build_object('successes', t.s, 'failures', t.f)
             end
      from (
        select
          least(public.game_death_save_pips(),
                greatest(0, floor(coalesce(public.game_num(j -> 'successes'), 0))))::integer as s,
          least(public.game_death_save_pips(),
                greatest(0, floor(coalesce(public.game_num(j -> 'failures'), 0))))::integer as f
      ) t
    )
  end;
$$;

-- Canonical wallet: refs trimmed + lower-cased, non-blank, amounts floored
-- at 0 and summed on collision. Anything that is not an object -> '{}'.
create or replace function public.game_sanitize_currency(j jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(j) is distinct from 'object' then '{}'::jsonb
    else coalesce(
      (
        select jsonb_object_agg(t.ref, t.amount)
        from (
          select
            lower(btrim(e.key)) as ref,
            sum(
              case
                when jsonb_typeof(e.value) = 'number'
                  then greatest(0, floor((e.value #>> '{}')::numeric))
                else 0
              end
            ) as amount
          from jsonb_each(j) e
          where btrim(e.key) <> ''
          group by lower(btrim(e.key))
        ) t
      ),
      '{}'::jsonb
    )
  end;
$$;

create or replace function public.game_restrictive_visibility(a text, b text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case greatest(
      case when a is null then 0 when a = 'party' then 1 when a = 'gm' then 2 else 3 end,
      case when b is null then 0 when b = 'party' then 1 when b = 'gm' then 2 else 3 end
    )
    when 1 then 'party'
    when 2 then 'gm'
    else 'private'
  end;
$$;

-- Copy `charges` from stacks of `p_source` onto stacks of `p_bag` that share
-- an `instanceId`. Everything else in the bag is preserved.
create or replace function public.game_merge_item_charges(p_bag jsonb, p_source jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      case
        when s.charges is not null then jsonb_set(x.e, '{charges}', s.charges)
        else x.e
      end
      order by x.ord
    ),
    '[]'::jsonb
  )
  from jsonb_array_elements(p_bag) with ordinality as x (e, ord)
  left join lateral (
    select t -> 'charges' as charges
    from jsonb_array_elements(
      case when jsonb_typeof(p_source) = 'array' then p_source else '[]'::jsonb end
    ) t
    where t ->> 'instanceId' = x.e ->> 'instanceId'
      and jsonb_typeof(t -> 'charges') = 'object'
    limit 1
  ) s on true;
$$;

-- `p_charges`: instanceId -> previous charges.current.
create or replace function public.game_set_item_charges(p_bag jsonb, p_charges jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      case
        when jsonb_typeof(x.e -> 'charges') = 'object'
         and jsonb_typeof(p_charges -> (x.e ->> 'instanceId')) = 'number'
          then jsonb_set(x.e, '{charges,current}', p_charges -> (x.e ->> 'instanceId'))
        else x.e
      end
      order by x.ord
    ),
    '[]'::jsonb
  )
  from jsonb_array_elements(p_bag) with ordinality as x (e, ord);
$$;

create or replace function public.game_set_resource(
  p_character_id text,
  p_ref text,
  p_value numeric
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_int integer := greatest(0, floor(p_value))::integer;
begin
  if p_ref is null or btrim(p_ref) = '' then
    raise exception 'invalid payload: resource ref must not be blank'
      using errcode = '22023';
  end if;

  if p_ref = 'hp' then
    update public.character_session_state
       set hp = v_int
     where character_id = p_character_id;
  else
    insert into public.character_resources (character_id, resource_ref, current_value)
    values (p_character_id, p_ref, v_int)
    on conflict (character_id, resource_ref)
      do update set current_value = excluded.current_value;
  end if;
end;
$$;

create or replace function public.game_get_resource(p_character_id text, p_ref text)
returns integer
language sql
stable
set search_path = ''
as $$
  select case
    when p_ref = 'hp' then (
      select st.hp from public.character_session_state st
      where st.character_id = p_character_id
    )
    else (
      select r.current_value from public.character_resources r
      where r.character_id = p_character_id and r.resource_ref = p_ref
    )
  end;
$$;

create or replace function public.game_set_meta_point(
  p_character_id text,
  p_ref text,
  p_value numeric
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_ref is null or btrim(p_ref) = '' then
    raise exception 'invalid payload: meta point ref must not be blank'
      using errcode = '22023';
  end if;

  update public.character_session_state
     set meta_points = case
           when floor(p_value) <= 0 then meta_points - btrim(p_ref)
           else jsonb_set(meta_points, array[btrim(p_ref)], to_jsonb(floor(p_value)::integer), true)
         end
   where character_id = p_character_id;
end;
$$;

create or replace function public.game_ensure_inventory(p_character_id text)
returns void
language sql
set search_path = ''
as $$
  insert into public.character_inventory (character_id)
  values (p_character_id)
  on conflict (character_id) do nothing;
$$;

-- Write bag / equipped / equipped_multi / attuned (currency is preserved) and
-- bump the inventory version.
create or replace function public.game_write_inventory(p_character_id text, p_inv jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_bag      jsonb := coalesce(p_inv -> 'bag', '[]'::jsonb);
  v_equipped jsonb := coalesce(p_inv -> 'equipped', '{}'::jsonb);
  v_multi    jsonb := coalesce(p_inv -> 'equippedMulti', '{}'::jsonb);
  v_attuned  jsonb := coalesce(p_inv -> 'attuned', '[]'::jsonb);
begin
  if jsonb_typeof(p_inv) is distinct from 'object'
     or jsonb_typeof(v_bag) <> 'array'
     or jsonb_typeof(v_equipped) <> 'object'
     or jsonb_typeof(v_multi) <> 'object'
     or jsonb_typeof(v_attuned) <> 'array' then
    raise exception 'invalid payload: malformed inventory'
      using errcode = '22023';
  end if;

  insert into public.character_inventory
    (character_id, bag, equipped, equipped_multi, attuned)
  values (p_character_id, v_bag, v_equipped, v_multi, v_attuned)
  on conflict (character_id) do update
    set bag = excluded.bag,
        equipped = excluded.equipped,
        equipped_multi = excluded.equipped_multi,
        attuned = excluded.attuned,
        version = public.character_inventory.version + 1;
end;
$$;

-- Version of the aggregate an event mutates (the value apply_game_event
-- returns as `version`): note version for note events, inventory version for
-- inventory/currency events, character version for lifecycle events, and the
-- session-state version for everything else.
create or replace function public.game_result_version(
  p_character_id text,
  p_event_type text,
  p_payload jsonb
)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(
    case
      when p_event_type = 'NOTE_UPSERTED' then (
        select n.version from public.character_notes n
        where n.character_id = p_character_id and n.id = p_payload #>> '{note,id}'
      )
      when p_event_type = 'NOTE_DELETED' then (
        select n.version from public.character_notes n
        where n.character_id = p_character_id and n.id = p_payload ->> 'noteId'
      )
      when p_event_type in ('INVENTORY_UPDATED', 'CURRENCY_SET') then (
        select i.version from public.character_inventory i
        where i.character_id = p_character_id
      )
      when p_event_type in ('CHARACTER_CREATED', 'CHARACTER_BUILD_UPDATED', 'CHARACTER_DELETED') then (
        select c.version from public.characters c where c.id = p_character_id
      )
      else (
        select st.version from public.character_session_state st
        where st.character_id = p_character_id
      )
    end,
    0
  );
$$;

-- Idempotency probe: NULL when `p_id` was never applied; otherwise the
-- duplicate result (after checking the caller may see that event).
create or replace function public.game_duplicate_result(p_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_existing public.game_events%rowtype;
begin
  select * into v_existing from public.game_events where id = p_id;
  if not found then
    return null;
  end if;

  if not (
    v_existing.actor_id = p_actor_id
    or public.can_read_character(v_existing.character_id)
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'status', 'duplicate',
    'seq', v_existing.seq,
    'version', public.game_result_version(
      v_existing.character_id, v_existing.event_type, v_existing.payload
    ),
    'conflict_row', null
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- UNDO_APPLIED: apply every InversePatch kind. Returns the effective note
-- visibility for `note` patches (used to stamp the stored event), else NULL.
-- ---------------------------------------------------------------------------
create or replace function public.game_apply_inverse_patch(
  p_character_id text,
  p_patch jsonb,
  p_actor_id uuid
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_kind    text;
  v_field   text;
  v_key     text;
  v_val     jsonb;
  v_num     numeric;
  v_slug    text;
  v_wallet  jsonb;
  v_note    public.character_notes%rowtype;
  v_note_id text;
  v_prev    jsonb;
  v_vis     text;
  v_color   text;
begin
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'invalid payload: inversePatch must be an object'
      using errcode = '22023';
  end if;

  v_kind := p_patch ->> 'kind';

  if v_kind = 'noop' then
    return null;

  elsif v_kind = 'vitality' then
    if p_patch ? 'hp' then
      perform public.game_set_resource(
        p_character_id, 'hp', public.game_req_num(p_patch -> 'hp', 'hp'));
    end if;
    if p_patch ? 'tempHp' then
      update public.character_session_state
         set temp_hp = greatest(0, floor(public.game_req_num(p_patch -> 'tempHp', 'tempHp')))::integer
       where character_id = p_character_id;
    end if;
    if p_patch ? 'deathSaves' then
      update public.character_session_state
         set death_saves = public.game_sanitize_death_saves(p_patch -> 'deathSaves')
       where character_id = p_character_id;
    end if;
    if jsonb_typeof(p_patch -> 'resources') = 'object' then
      for v_key, v_val in select * from jsonb_each(p_patch -> 'resources') loop
        perform public.game_set_resource(
          p_character_id, v_key, public.game_req_num(v_val, v_key));
      end loop;
    end if;
    return null;

  elsif v_kind = 'resources' then
    if jsonb_typeof(p_patch -> 'values') is distinct from 'object' then
      raise exception 'invalid payload: resources patch needs values'
        using errcode = '22023';
    end if;
    for v_key, v_val in select * from jsonb_each(p_patch -> 'values') loop
      perform public.game_set_resource(
        p_character_id, v_key, public.game_req_num(v_val, v_key));
    end loop;
    return null;

  elsif v_kind = 'rest' then
    if jsonb_typeof(p_patch -> 'resources') = 'object' then
      for v_key, v_val in select * from jsonb_each(p_patch -> 'resources') loop
        perform public.game_set_resource(
          p_character_id, v_key, public.game_req_num(v_val, v_key));
      end loop;
    end if;
    if p_patch ? 'tempHp' then
      update public.character_session_state
         set temp_hp = greatest(0, floor(public.game_req_num(p_patch -> 'tempHp', 'tempHp')))::integer
       where character_id = p_character_id;
    end if;
    if p_patch ? 'deathSaves' then
      update public.character_session_state
         set death_saves = public.game_sanitize_death_saves(p_patch -> 'deathSaves')
       where character_id = p_character_id;
    end if;
    if jsonb_typeof(p_patch -> 'itemCharges') = 'object' then
      perform public.game_ensure_inventory(p_character_id);
      update public.character_inventory
         set bag = public.game_set_item_charges(bag, p_patch -> 'itemCharges'),
             version = version + 1
       where character_id = p_character_id;
    end if;
    return null;

  elsif v_kind = 'session_field' then
    v_field := p_patch ->> 'field';
    if v_field = 'exhaustion' then
      update public.character_session_state
         set exhaustion = greatest(0, floor(public.game_req_num(p_patch -> 'value', 'value')))::integer
       where character_id = p_character_id;
    elsif v_field = 'concentratingOn' then
      v_val := p_patch -> 'value';
      if v_val is null or jsonb_typeof(v_val) not in ('null', 'object') then
        raise exception 'invalid payload: concentratingOn value'
          using errcode = '22023';
      end if;
      update public.character_session_state
         set concentrating_on = case when jsonb_typeof(v_val) = 'null' then null else v_val end
       where character_id = p_character_id;
    elsif v_field = 'condition' then
      v_slug := btrim(p_patch ->> 'slug');
      if v_slug is null or v_slug = '' then
        raise exception 'invalid payload: condition slug'
          using errcode = '22023';
      end if;
      if public.game_bool(p_patch -> 'wasPresent') is true then
        insert into public.character_conditions (character_id, condition_slug, applied_by)
        values (p_character_id, v_slug, p_actor_id)
        on conflict (character_id, condition_slug) do nothing;
      else
        delete from public.character_conditions
         where character_id = p_character_id and condition_slug = v_slug;
      end if;
    else
      raise exception 'invalid payload: unknown session_field %', v_field
        using errcode = '22023';
    end if;
    return null;

  elsif v_kind = 'meta_point' then
    perform public.game_set_meta_point(
      p_character_id,
      p_patch ->> 'ref',
      public.game_req_num(p_patch -> 'value', 'value'));
    return null;

  elsif v_kind = 'inventory' then
    perform public.game_write_inventory(p_character_id, p_patch -> 'inventory');
    return null;

  elsif v_kind = 'currency' then
    perform public.game_ensure_inventory(p_character_id);
    if p_patch ->> 'mode' = 'replace' then
      v_prev := p_patch -> 'previous';
      update public.character_inventory
         set currency = case
               when jsonb_typeof(v_prev) = 'object' then public.game_sanitize_currency(v_prev)
               else null
             end,
             version = version + 1
       where character_id = p_character_id;
    elsif p_patch ->> 'mode' = 'refs' then
      if jsonb_typeof(p_patch -> 'previous') is distinct from 'object' then
        raise exception 'invalid payload: currency patch needs previous'
          using errcode = '22023';
      end if;
      select coalesce(i.currency, '{}'::jsonb) into v_wallet
        from public.character_inventory i
       where i.character_id = p_character_id;
      for v_key, v_val in select * from jsonb_each(p_patch -> 'previous') loop
        if jsonb_typeof(v_val) = 'null' then
          v_wallet := v_wallet - lower(btrim(v_key));
        else
          v_wallet := jsonb_set(
            v_wallet,
            array[lower(btrim(v_key))],
            to_jsonb(greatest(0, floor(public.game_req_num(v_val, v_key)))::bigint),
            true
          );
        end if;
      end loop;
      update public.character_inventory
         set currency = case
               when v_wallet = '{}'::jsonb
                and public.game_bool(p_patch -> 'walletWasUndefined') is true
                 then null
               else v_wallet
             end,
             version = version + 1
       where character_id = p_character_id;
    else
      raise exception 'invalid payload: unknown currency patch mode'
        using errcode = '22023';
    end if;
    return null;

  elsif v_kind = 'note' then
    if jsonb_typeof(p_patch -> 'noteId') is distinct from 'string'
       or btrim(p_patch ->> 'noteId') = '' then
      raise exception 'invalid payload: note patch needs noteId'
        using errcode = '22023';
    end if;
    v_note_id := p_patch ->> 'noteId';
    v_prev := p_patch -> 'previous';

    select * into v_note
      from public.character_notes n
     where n.character_id = p_character_id and n.id = v_note_id
       for update;

    if found and not (
      v_note.author_id = p_actor_id
      or v_note.visibility = 'party'
      or (v_note.visibility = 'gm' and public.is_character_gm(p_character_id))
    ) then
      raise exception 'not authorized to edit this note' using errcode = '42501';
    end if;

    if v_prev is null or jsonb_typeof(v_prev) = 'null' then
      -- The note did not exist before the undone event: remove it.
      if found and v_note.deleted_at is null then
        update public.character_notes
           set deleted_at = now(), version = version + 1
         where character_id = p_character_id and id = v_note_id;
      end if;
      return public.game_restrictive_visibility(
        case when found then v_note.visibility end, null);
    end if;

    if jsonb_typeof(v_prev) <> 'object'
       or jsonb_typeof(v_prev -> 'body') is distinct from 'string'
       or btrim(v_prev ->> 'body') = '' then
      raise exception 'invalid payload: note patch previous'
        using errcode = '22023';
    end if;
    v_vis := coalesce(v_prev ->> 'visibility', 'private');
    if v_vis not in ('private', 'party', 'gm') then
      raise exception 'invalid payload: note visibility'
        using errcode = '22023';
    end if;
    v_color := nullif(btrim(case when jsonb_typeof(v_prev -> 'color') = 'string'
                                 then v_prev ->> 'color' end), '');

    if found then
      update public.character_notes
         set body = v_prev ->> 'body',
             visibility = v_vis,
             color = v_color,
             deleted_at = null,
             version = version + 1
       where character_id = p_character_id and id = v_note_id;
    else
      insert into public.character_notes
        (character_id, id, author_id, body, visibility, color)
      values (p_character_id, v_note_id, p_actor_id, v_prev ->> 'body', v_vis, v_color);
    end if;

    return public.game_restrictive_visibility(
      v_vis, case when found then v_note.visibility end);

  else
    raise exception 'invalid payload: unknown inversePatch kind %', v_kind
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.game_num(jsonb) from public, anon, authenticated;
revoke all on function public.game_bool(jsonb) from public, anon, authenticated;
revoke all on function public.game_req_num(jsonb, text) from public, anon, authenticated;
revoke all on function public.game_death_save_pips() from public, anon, authenticated;
revoke all on function public.game_sanitize_death_saves(jsonb) from public, anon, authenticated;
revoke all on function public.game_sanitize_currency(jsonb) from public, anon, authenticated;
revoke all on function public.game_restrictive_visibility(text, text) from public, anon, authenticated;
revoke all on function public.game_merge_item_charges(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.game_set_item_charges(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.game_set_resource(text, text, numeric) from public, anon, authenticated;
revoke all on function public.game_get_resource(text, text) from public, anon, authenticated;
revoke all on function public.game_set_meta_point(text, text, numeric) from public, anon, authenticated;
revoke all on function public.game_ensure_inventory(text) from public, anon, authenticated;
revoke all on function public.game_write_inventory(text, jsonb) from public, anon, authenticated;
revoke all on function public.game_result_version(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.game_duplicate_result(uuid, uuid) from public, anon, authenticated;
revoke all on function public.game_apply_inverse_patch(text, jsonb, uuid) from public, anon, authenticated;

-- ============================================================================
-- apply_game_event: the single write path for game_events.
-- ============================================================================
create or replace function public.apply_game_event(
  p_id                uuid,
  p_event_type        text,
  p_character_id      text,
  p_payload           jsonb,
  p_campaign_id       uuid default null,
  p_session_id        uuid default null,
  p_device_id         text default 'unknown',
  p_base_version      integer default 0,
  p_client_created_at timestamptz default now(),
  p_inverse_patch     jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_event_types constant text[] := array[
    'VITALITY_DAMAGE', 'VITALITY_HEAL', 'TEMP_HP_SET', 'DEATH_SAVE_SET',
    'HIT_DIE_SPENT', 'RESOURCE_DELTA', 'REST_APPLIED', 'CONDITION_ADDED',
    'CONDITION_REMOVED', 'EXHAUSTION_SET', 'CONCENTRATION_SET',
    'META_POINT_SET', 'INVENTORY_UPDATED', 'CURRENCY_SET', 'NOTE_UPSERTED',
    'NOTE_DELETED', 'CHARACTER_CREATED', 'CHARACTER_BUILD_UPDATED',
    'CHARACTER_DELETED', 'UNDO_APPLIED'
  ];

  v_actor_id       uuid := (select auth.uid());
  v_dup            jsonb;
  v_char           public.characters%rowtype;
  v_state          public.character_session_state%rowtype;
  v_note           public.character_notes%rowtype;
  v_seq            bigint;
  v_version        integer;
  v_stored_payload jsonb := p_payload;
  v_stored_inverse jsonb := p_inverse_patch;
  v_snapshot       jsonb;
  v_inv            jsonb;
  v_wallet         jsonb;
  v_note_in        jsonb;
  v_note_id        text;
  v_note_vis       text;
  v_color          text;
  v_note_body      text;
  v_key            text;
  v_val            jsonb;
  v_ref            text;
  v_slug           text;
  v_mode           text;
  v_kind           text;
  v_outcome        text;
  v_ds             jsonb;
  v_amount         numeric;
  v_cap            numeric;
  v_n              numeric;
  v_hp             integer;
  v_next           integer;
  v_cur            integer;
  v_succ           integer;
  v_fail           integer;
  v_pips           integer := public.game_death_save_pips();
  v_dead           boolean;
  v_clear_ds       boolean;
  v_can_edit       boolean;
  v_system_key     text;
  v_type           text;
  v_language       text;
  v_name           text;
  v_schema_version integer;
begin
  -- 1) Actor ---------------------------------------------------------------
  if v_actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- 2) Input validation ----------------------------------------------------
  if p_id is null then
    raise exception 'invalid input: id is required' using errcode = '22023';
  end if;
  if p_character_id is null or btrim(p_character_id) = '' then
    raise exception 'invalid input: character id is required' using errcode = '22023';
  end if;
  if p_device_id is null or btrim(p_device_id) = '' then
    raise exception 'invalid input: device id is required' using errcode = '22023';
  end if;
  if p_event_type is null or not (p_event_type = any (c_event_types)) then
    raise exception 'invalid input: unknown event type %', p_event_type
      using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'invalid input: payload must be an object' using errcode = '22023';
  end if;
  if p_inverse_patch is not null and jsonb_typeof(p_inverse_patch) <> 'object' then
    raise exception 'invalid input: inverse patch must be an object' using errcode = '22023';
  end if;
  if p_base_version is null or p_base_version < 0 then
    raise exception 'invalid input: base version' using errcode = '22023';
  end if;
  if p_client_created_at is null then
    raise exception 'invalid input: client created at is required' using errcode = '22023';
  end if;

  if p_campaign_id is not null
     and not (public.is_campaign_member(p_campaign_id) or public.is_campaign_gm(p_campaign_id)) then
    raise exception 'not authorized for this campaign' using errcode = '42501';
  end if;
  if p_session_id is not null
     and not (public.is_session_member(p_session_id) or public.is_session_gm(p_session_id)) then
    raise exception 'not authorized for this session' using errcode = '42501';
  end if;

  -- 3) Idempotency (fast path) ---------------------------------------------
  v_dup := public.game_duplicate_result(p_id, v_actor_id);
  if v_dup is not null then
    return v_dup;
  end if;

  -- 4) Locking & authorization ---------------------------------------------
  if p_event_type = 'CHARACTER_CREATED' then
    perform pg_advisory_xact_lock(hashtext('rpv:character:' || p_character_id));

    v_dup := public.game_duplicate_result(p_id, v_actor_id);
    if v_dup is not null then
      return v_dup;
    end if;

    if exists (select 1 from public.characters c where c.id = p_character_id) then
      raise exception 'character % already exists', p_character_id
        using errcode = '23505';
    end if;

    v_snapshot := p_payload -> 'snapshot';
    if jsonb_typeof(v_snapshot) is distinct from 'object' then
      raise exception 'invalid payload: CHARACTER_CREATED requires a snapshot'
        using errcode = '22023';
    end if;

    v_name := btrim(v_snapshot ->> 'name');
    v_system_key := btrim(coalesce(v_snapshot ->> 'system', p_payload ->> 'system'));
    v_type := coalesce(v_snapshot ->> 'type', p_payload ->> 'characterType', 'player');
    v_language := btrim(coalesce(v_snapshot ->> 'language', p_payload ->> 'locale', 'en'));
    v_schema_version := greatest(1, coalesce(floor(public.game_num(v_snapshot -> 'schemaVersion'))::integer, 1));
    if v_name is null or v_name = '' then
      raise exception 'invalid payload: snapshot.name is required' using errcode = '22023';
    end if;
    if v_system_key is null or v_system_key = '' then
      raise exception 'invalid payload: system is required' using errcode = '22023';
    end if;
    if v_type not in ('player', 'enemy', 'npc') then
      raise exception 'invalid payload: character type %', v_type using errcode = '22023';
    end if;

    insert into public.characters (
      id, owner_id, campaign_id, schema_version, character_type, system_key,
      language, name, base_stats, selections, system_data
    ) values (
      p_character_id,
      v_actor_id,
      p_campaign_id,
      v_schema_version,
      v_type,
      v_system_key,
      v_language,
      v_name,
      case when jsonb_typeof(v_snapshot -> 'baseStats') = 'object'
           then v_snapshot -> 'baseStats' else '{}'::jsonb end,
      case when jsonb_typeof(v_snapshot -> 'selections') = 'object'
           then (v_snapshot -> 'selections') - 'inventory' - 'currency'
           else '{}'::jsonb end,
      case when jsonb_typeof(v_snapshot -> 'systemData') = 'object'
           then v_snapshot -> 'systemData' else '{}'::jsonb end
    );

    v_inv := v_snapshot #> '{selections,inventory}';
    if jsonb_typeof(v_inv) is distinct from 'object' then
      v_inv := '{}'::jsonb;
    end if;
    perform public.game_write_inventory(p_character_id, v_inv);
    update public.character_inventory
       set version = 1,
           currency = case
             when jsonb_typeof(v_snapshot #> '{selections,currency}') = 'object'
               then public.game_sanitize_currency(v_snapshot #> '{selections,currency}')
             else null
           end
     where character_id = p_character_id;

    v_ds := v_snapshot -> 'session';
    insert into public.character_session_state (
      character_id, session_id, hp, temp_hp, exhaustion, concentrating_on,
      death_saves, meta_points
    ) values (
      p_character_id,
      p_session_id,
      greatest(0, floor(coalesce(public.game_num(v_snapshot #> '{resources,hp}'), 0)))::integer,
      greatest(0, floor(coalesce(public.game_num(v_ds -> 'tempHp'), 0)))::integer,
      greatest(0, floor(coalesce(public.game_num(v_ds -> 'exhaustion'), 0)))::integer,
      case when jsonb_typeof(v_ds -> 'concentratingOn') = 'object'
           then v_ds -> 'concentratingOn' end,
      public.game_sanitize_death_saves(v_ds -> 'deathSaves'),
      coalesce(
        (
          select jsonb_object_agg(btrim(m.key), floor((m.value #>> '{}')::numeric)::integer)
          from jsonb_each(
            case when jsonb_typeof(v_ds -> 'metaPoints') = 'object'
                 then v_ds -> 'metaPoints' else '{}'::jsonb end
          ) m
          where btrim(m.key) <> ''
            and jsonb_typeof(m.value) = 'number'
            and floor((m.value #>> '{}')::numeric) > 0
        ),
        '{}'::jsonb
      )
    );

    if jsonb_typeof(v_snapshot -> 'resources') = 'object' then
      for v_key, v_val in select * from jsonb_each(v_snapshot -> 'resources') loop
        if v_key <> 'hp' and btrim(v_key) <> '' and jsonb_typeof(v_val) = 'number' then
          perform public.game_set_resource(p_character_id, v_key, public.game_num(v_val));
        end if;
      end loop;
    end if;

    if jsonb_typeof(v_ds -> 'activeConditions') = 'array' then
      insert into public.character_conditions (character_id, condition_slug, applied_by)
      select distinct p_character_id, btrim(e #>> '{}'), v_actor_id
        from jsonb_array_elements(v_ds -> 'activeConditions') e
       where jsonb_typeof(e) = 'string' and btrim(e #>> '{}') <> ''
      on conflict (character_id, condition_slug) do nothing;
    end if;

    if jsonb_typeof(v_snapshot -> 'notes') = 'array' then
      for v_note_in in select * from jsonb_array_elements(v_snapshot -> 'notes') loop
        continue when jsonb_typeof(v_note_in) <> 'object'
          or jsonb_typeof(v_note_in -> 'id') is distinct from 'string'
          or btrim(v_note_in ->> 'id') = ''
          or char_length(v_note_in ->> 'id') > 128
          or jsonb_typeof(v_note_in -> 'body') is distinct from 'string'
          or btrim(v_note_in ->> 'body') = '';

        v_note_vis := v_note_in ->> 'visibility';
        if v_note_vis is null or v_note_vis not in ('private', 'party', 'gm') then
          v_note_vis := 'private';
        end if;

        insert into public.character_notes
          (character_id, id, author_id, body, visibility, color)
        values (
          p_character_id,
          v_note_in ->> 'id',
          v_actor_id,
          v_note_in ->> 'body',
          v_note_vis,
          nullif(btrim(case when jsonb_typeof(v_note_in -> 'color') = 'string'
                            then v_note_in ->> 'color' end), '')
        )
        on conflict (character_id, id) do nothing;
      end loop;
    end if;

  else
    -- Authorize against an unlocked read first so unauthorized callers can
    -- never take (or wait for) the row lock.
    select * into v_char from public.characters c where c.id = p_character_id;
    if not found then
      raise exception 'character % not found', p_character_id using errcode = 'P0002';
    end if;

    if p_event_type in ('CHARACTER_BUILD_UPDATED', 'CHARACTER_DELETED') then
      if v_char.owner_id <> v_actor_id then
        raise exception 'only the character owner may do this' using errcode = '42501';
      end if;
    elsif not (
      v_char.owner_id = v_actor_id or public.is_character_gm(p_character_id)
    ) then
      raise exception 'not authorized for this character' using errcode = '42501';
    end if;

    select * into v_char
      from public.characters c
     where c.id = p_character_id
       for update;
    if not found then
      raise exception 'character % not found', p_character_id using errcode = 'P0002';
    end if;

    v_dup := public.game_duplicate_result(p_id, v_actor_id);
    if v_dup is not null then
      return v_dup;
    end if;

    if v_char.deleted_at is not null then
      raise exception 'character % was deleted', p_character_id using errcode = 'P0002';
    end if;

    insert into public.character_session_state (character_id)
    values (p_character_id)
    on conflict (character_id) do nothing;

    select * into v_state
      from public.character_session_state st
     where st.character_id = p_character_id
       for update;

    -- 5) State mutations ---------------------------------------------------
    case p_event_type

      when 'VITALITY_DAMAGE' then
        v_amount := greatest(0, floor(public.game_req_num(p_payload -> 'amount', 'amount')));
        v_n := least(v_state.temp_hp, v_amount);
        update public.character_session_state
           set temp_hp = (v_state.temp_hp - v_n)::integer,
               hp = greatest(0, v_state.hp - (v_amount - v_n))::integer
         where character_id = p_character_id;

      when 'VITALITY_HEAL' then
        v_amount := greatest(0, floor(public.game_req_num(p_payload -> 'amount', 'amount')));
        v_cap := public.game_num(p_payload -> 'maxHpCap');
        v_n := case
                 when v_cap is null then v_state.hp + v_amount
                 else least(greatest(v_cap, 0), v_state.hp + v_amount)
               end;
        v_next := floor(greatest(v_state.hp, v_n))::integer;
        v_clear_ds := v_next > 0
          and (
            v_state.hp <= 0
            or public.game_bool(p_payload -> 'clearDeathSavesWhenPositive') is true
          );
        update public.character_session_state
           set hp = v_next,
               death_saves = case when v_clear_ds then null else death_saves end
         where character_id = p_character_id;

      when 'TEMP_HP_SET' then
        update public.character_session_state
           set temp_hp = greatest(0, floor(public.game_req_num(p_payload -> 'value', 'value')))::integer
         where character_id = p_character_id;

      when 'DEATH_SAVE_SET' then
        v_mode := p_payload ->> 'mode';
        if v_mode = 'set' then
          if not (p_payload ? 'deathSaves')
             or jsonb_typeof(p_payload -> 'deathSaves') not in ('null', 'object') then
            raise exception 'invalid payload: deathSaves' using errcode = '22023';
          end if;
          update public.character_session_state
             set death_saves = public.game_sanitize_death_saves(p_payload -> 'deathSaves')
           where character_id = p_character_id;
        elsif v_mode = 'outcome' then
          v_outcome := p_payload ->> 'outcome';
          if v_outcome is null
             or v_outcome not in ('success', 'failure', 'critical_failure', 'critical_success') then
            raise exception 'invalid payload: outcome' using errcode = '22023';
          end if;
          v_succ := coalesce(floor(public.game_num(v_state.death_saves -> 'successes')), 0)::integer;
          v_fail := coalesce(floor(public.game_num(v_state.death_saves -> 'failures')), 0)::integer;
          v_dead := v_fail >= v_pips;

          if v_state.hp = 0 or v_dead then
            if v_outcome = 'critical_success' then
              update public.character_session_state
                 set hp = hp + 1,
                     death_saves = case when hp <= 0 then null else death_saves end
               where character_id = p_character_id;
            elsif not v_dead then
              if v_outcome = 'success' then
                v_succ := least(v_pips, v_succ + 1);
              elsif v_outcome = 'failure' then
                v_fail := least(v_pips, v_fail + 1);
              else
                v_fail := least(v_pips, v_fail + 2);
              end if;
              update public.character_session_state
                 set death_saves = jsonb_build_object('successes', v_succ, 'failures', v_fail)
               where character_id = p_character_id;
            end if;
          end if;
        else
          raise exception 'invalid payload: death save mode' using errcode = '22023';
        end if;

      when 'HIT_DIE_SPENT' then
        v_ref := coalesce(nullif(btrim(p_payload ->> 'hitDiceRef'), ''), 'hit-dice');
        if v_ref = 'hp' then
          raise exception 'invalid payload: hitDiceRef cannot be hp' using errcode = '22023';
        end if;
        v_cur := coalesce(public.game_get_resource(p_character_id, v_ref), 0);
        if v_cur >= 1 then
          v_amount := greatest(0, floor(coalesce(
            public.game_num(p_payload -> 'healAmount'),
            greatest(1, public.game_req_num(p_payload -> 'dieRoll', 'dieRoll'))
          )));
          v_cap := public.game_num(p_payload -> 'maxHpCap');
          v_n := case
                   when v_cap is null then v_state.hp + v_amount
                   else least(greatest(v_cap, 0), v_state.hp + v_amount)
                 end;
          v_next := floor(greatest(v_state.hp, v_n))::integer;
          perform public.game_set_resource(p_character_id, v_ref, v_cur - 1);
          update public.character_session_state
             set hp = v_next,
                 death_saves = case
                   when v_state.hp <= 0 and v_next > 0 then null
                   else death_saves
                 end
           where character_id = p_character_id;
        end if;

      when 'RESOURCE_DELTA' then
        v_ref := p_payload ->> 'ref';
        if jsonb_typeof(p_payload -> 'ref') is distinct from 'string' or btrim(v_ref) = '' then
          raise exception 'invalid payload: ref' using errcode = '22023';
        end if;
        v_amount := floor(public.game_req_num(p_payload -> 'delta', 'delta'));
        v_cap := public.game_num(p_payload -> 'maxCap');
        v_cur := coalesce(public.game_get_resource(p_character_id, v_ref), 0);
        v_n := v_cur + v_amount;
        v_n := case
                 when v_cap is null then greatest(0, v_n)
                 else greatest(0, least(v_cap, v_n))
               end;
        perform public.game_set_resource(p_character_id, v_ref, v_n);

      when 'REST_APPLIED' then
        v_kind := p_payload ->> 'kind';
        if jsonb_typeof(p_payload -> 'kind') is distinct from 'string' or btrim(v_kind) = '' then
          raise exception 'invalid payload: kind' using errcode = '22023';
        end if;

        if p_payload ? 'resourceTargets'
           and jsonb_typeof(p_payload -> 'resourceTargets') <> 'null' then
          if jsonb_typeof(p_payload -> 'resourceTargets') <> 'object' then
            raise exception 'invalid payload: resourceTargets' using errcode = '22023';
          end if;
          for v_key, v_val in select * from jsonb_each(p_payload -> 'resourceTargets') loop
            perform public.game_set_resource(
              p_character_id, v_key, public.game_req_num(v_val, v_key));
          end loop;
        end if;

        if jsonb_typeof(p_payload -> 'hpTarget') = 'number' then
          perform public.game_set_resource(
            p_character_id, 'hp', public.game_num(p_payload -> 'hpTarget'));
        end if;

        if coalesce(public.game_bool(p_payload -> 'clearTempHp'), v_kind = 'long_rest') then
          update public.character_session_state
             set temp_hp = 0
           where character_id = p_character_id;
        end if;
        if coalesce(public.game_bool(p_payload -> 'clearDeathSaves'), v_kind = 'long_rest') then
          update public.character_session_state
             set death_saves = null
           where character_id = p_character_id;
        end if;

        if jsonb_typeof(p_payload #> '{rechargedInventory,bag}') = 'array' then
          perform public.game_ensure_inventory(p_character_id);
          update public.character_inventory
             set bag = public.game_merge_item_charges(
                   bag, p_payload #> '{rechargedInventory,bag}'),
                 version = version + 1
           where character_id = p_character_id;
        end if;

      when 'CONDITION_ADDED' then
        v_slug := btrim(p_payload ->> 'slug');
        if jsonb_typeof(p_payload -> 'slug') is distinct from 'string' or v_slug = '' then
          raise exception 'invalid payload: slug' using errcode = '22023';
        end if;
        insert into public.character_conditions (character_id, condition_slug, applied_by)
        values (p_character_id, v_slug, v_actor_id)
        on conflict (character_id, condition_slug) do nothing;

      when 'CONDITION_REMOVED' then
        v_slug := btrim(p_payload ->> 'slug');
        if jsonb_typeof(p_payload -> 'slug') is distinct from 'string' or v_slug = '' then
          raise exception 'invalid payload: slug' using errcode = '22023';
        end if;
        delete from public.character_conditions
         where character_id = p_character_id and condition_slug = v_slug;

      when 'EXHAUSTION_SET' then
        update public.character_session_state
           set exhaustion = greatest(0, floor(public.game_req_num(p_payload -> 'level', 'level')))::integer
         where character_id = p_character_id;

      when 'CONCENTRATION_SET' then
        v_val := p_payload -> 'concentration';
        if v_val is null or jsonb_typeof(v_val) not in ('null', 'object') then
          raise exception 'invalid payload: concentration' using errcode = '22023';
        end if;
        if jsonb_typeof(v_val) = 'object'
           and (jsonb_typeof(v_val -> 'slug') is distinct from 'string'
                or btrim(v_val ->> 'slug') = '') then
          raise exception 'invalid payload: concentration.slug' using errcode = '22023';
        end if;
        update public.character_session_state
           set concentrating_on = case when jsonb_typeof(v_val) = 'null' then null else v_val end
         where character_id = p_character_id;

      when 'META_POINT_SET' then
        perform public.game_set_meta_point(
          p_character_id,
          p_payload ->> 'ref',
          public.game_req_num(p_payload -> 'value', 'value'));

      when 'INVENTORY_UPDATED' then
        v_inv := coalesce(
          p_payload -> 'resultingInventory',
          case when p_payload #>> '{action,type}' = 'replace'
               then p_payload #> '{action,inventory}' end
        );
        if v_inv is null then
          raise exception 'invalid payload: INVENTORY_UPDATED requires resultingInventory'
            using errcode = '22023';
        end if;
        perform public.game_write_inventory(p_character_id, v_inv);

      when 'CURRENCY_SET' then
        v_mode := p_payload ->> 'mode';
        perform public.game_ensure_inventory(p_character_id);
        select i.currency into v_wallet
          from public.character_inventory i
         where i.character_id = p_character_id;

        if v_mode = 'replace' then
          if not (p_payload ? 'currency')
             or jsonb_typeof(p_payload -> 'currency') not in ('null', 'object') then
            raise exception 'invalid payload: currency' using errcode = '22023';
          end if;
          v_wallet := case
            when jsonb_typeof(p_payload -> 'currency') = 'object'
              then public.game_sanitize_currency(p_payload -> 'currency')
            else null
          end;
        elsif v_mode in ('set', 'adjust') then
          v_ref := lower(btrim(p_payload ->> 'ref'));
          if jsonb_typeof(p_payload -> 'ref') is distinct from 'string' or v_ref = '' then
            raise exception 'invalid payload: ref' using errcode = '22023';
          end if;
          v_wallet := public.game_sanitize_currency(coalesce(v_wallet, '{}'::jsonb));
          if v_mode = 'set' then
            v_n := public.game_req_num(p_payload -> 'amount', 'amount');
          else
            v_n := coalesce(public.game_num(v_wallet -> v_ref), 0)
                   + public.game_req_num(p_payload -> 'delta', 'delta');
          end if;
          v_wallet := jsonb_set(
            v_wallet, array[v_ref], to_jsonb(greatest(0, floor(v_n))::bigint), true);
        else
          raise exception 'invalid payload: currency mode' using errcode = '22023';
        end if;

        update public.character_inventory
           set currency = v_wallet,
               version = version + 1
         where character_id = p_character_id;

      when 'NOTE_UPSERTED' then
        v_note_in := p_payload -> 'note';
        if jsonb_typeof(v_note_in) is distinct from 'object' then
          raise exception 'invalid payload: note' using errcode = '22023';
        end if;
        if jsonb_typeof(v_note_in -> 'id') is distinct from 'string'
           or btrim(v_note_in ->> 'id') = ''
           or char_length(v_note_in ->> 'id') > 128 then
          raise exception 'invalid payload: note.id' using errcode = '22023';
        end if;
        if jsonb_typeof(v_note_in -> 'body') is distinct from 'string'
           or btrim(v_note_in ->> 'body') = '' then
          raise exception 'invalid payload: note.body' using errcode = '22023';
        end if;
        v_note_id := v_note_in ->> 'id';
        v_note_body := v_note_in ->> 'body';
        v_note_vis := coalesce(v_note_in ->> 'visibility', 'private');
        if v_note_vis not in ('private', 'party', 'gm') then
          raise exception 'invalid payload: note.visibility' using errcode = '22023';
        end if;

        -- Color: payload.color ('default' or null clears) else note.color.
        if p_payload ? 'color' and jsonb_typeof(p_payload -> 'color') = 'null' then
          v_color := null;
        elsif jsonb_typeof(p_payload -> 'color') = 'string' then
          v_color := case when p_payload ->> 'color' = 'default'
                          then null else nullif(btrim(p_payload ->> 'color'), '') end;
        elsif jsonb_typeof(v_note_in -> 'color') = 'string' then
          v_color := nullif(btrim(v_note_in ->> 'color'), '');
        else
          v_color := null;
        end if;

        select * into v_note
          from public.character_notes n
         where n.character_id = p_character_id and n.id = v_note_id
           for update;

        if found then
          v_can_edit := v_note.author_id = v_actor_id
            or v_note.visibility = 'party'
            or (v_note.visibility = 'gm' and public.is_character_gm(p_character_id));
          if not v_can_edit then
            raise exception 'not authorized to edit this note' using errcode = '42501';
          end if;

          if p_payload ? 'baseVersion'
             and jsonb_typeof(p_payload -> 'baseVersion') = 'number'
             and (
               v_note.version::numeric <> (p_payload ->> 'baseVersion')::numeric
               or v_note.deleted_at is not null
             ) then
            return jsonb_build_object(
              'status', 'conflict',
              'seq', null,
              'version', v_note.version,
              'conflict_row', to_jsonb(v_note)
            );
          end if;

          update public.character_notes
             set body = v_note_body,
                 visibility = v_note_vis,
                 color = v_color,
                 deleted_at = null,
                 version = v_note.version + 1
           where character_id = p_character_id and id = v_note_id;

          v_note_vis := public.game_restrictive_visibility(v_note_vis, v_note.visibility);
        else
          insert into public.character_notes
            (character_id, id, author_id, body, visibility, color, version)
          values
            (p_character_id, v_note_id, v_actor_id, v_note_body, v_note_vis, v_color, 1);
        end if;

        v_note_vis := public.game_restrictive_visibility(
          v_note_vis, p_inverse_patch #>> '{previous,visibility}');

      when 'NOTE_DELETED' then
        if jsonb_typeof(p_payload -> 'noteId') is distinct from 'string'
           or btrim(p_payload ->> 'noteId') = '' then
          raise exception 'invalid payload: noteId' using errcode = '22023';
        end if;
        v_note_id := p_payload ->> 'noteId';

        select * into v_note
          from public.character_notes n
         where n.character_id = p_character_id and n.id = v_note_id
           for update;

        if found then
          v_can_edit := v_note.author_id = v_actor_id
            or v_note.visibility = 'party'
            or (v_note.visibility = 'gm' and public.is_character_gm(p_character_id));
          if not v_can_edit then
            raise exception 'not authorized to delete this note' using errcode = '42501';
          end if;
          if v_note.deleted_at is null then
            update public.character_notes
               set deleted_at = now(),
                   version = v_note.version + 1
             where character_id = p_character_id and id = v_note_id;
          end if;
          v_note_vis := public.game_restrictive_visibility(
            v_note.visibility, p_inverse_patch #>> '{previous,visibility}');
        else
          v_note_vis := 'private';
        end if;

      when 'CHARACTER_BUILD_UPDATED' then
        v_snapshot := p_payload -> 'snapshot';
        if jsonb_typeof(v_snapshot) is distinct from 'object' then
          raise exception 'invalid payload: CHARACTER_BUILD_UPDATED requires a snapshot'
            using errcode = '22023';
        end if;
        if v_snapshot ? 'name'
           and (jsonb_typeof(v_snapshot -> 'name') is distinct from 'string'
                or btrim(v_snapshot ->> 'name') = '') then
          raise exception 'invalid payload: snapshot.name' using errcode = '22023';
        end if;

        update public.characters
           set name = coalesce(btrim(v_snapshot ->> 'name'), name),
               language = coalesce(nullif(btrim(v_snapshot ->> 'language'), ''), language),
               schema_version = greatest(
                 1, coalesce(floor(public.game_num(v_snapshot -> 'schemaVersion'))::integer, schema_version)),
               base_stats = case when jsonb_typeof(v_snapshot -> 'baseStats') = 'object'
                                 then v_snapshot -> 'baseStats' else base_stats end,
               selections = case when jsonb_typeof(v_snapshot -> 'selections') = 'object'
                                 then (v_snapshot -> 'selections') - 'inventory' - 'currency'
                                 else selections end,
               system_data = case when jsonb_typeof(v_snapshot -> 'systemData') = 'object'
                                  then v_snapshot -> 'systemData' else system_data end,
               version = version + 1
         where id = p_character_id;

        if jsonb_typeof(v_snapshot #> '{selections,inventory}') = 'object' then
          perform public.game_write_inventory(
            p_character_id, v_snapshot #> '{selections,inventory}');
        end if;
        if jsonb_typeof(v_snapshot #> '{selections,currency}') = 'object' then
          perform public.game_ensure_inventory(p_character_id);
          update public.character_inventory
             set currency = public.game_sanitize_currency(v_snapshot #> '{selections,currency}'),
                 version = version + 1
           where character_id = p_character_id;
        end if;

        if jsonb_typeof(v_snapshot -> 'resources') = 'object' then
          if jsonb_typeof(v_snapshot #> '{resources,hp}') = 'number' then
            perform public.game_set_resource(
              p_character_id, 'hp', public.game_num(v_snapshot #> '{resources,hp}'));
          end if;
          for v_key, v_val in select * from jsonb_each(v_snapshot -> 'resources') loop
            if v_key <> 'hp' and btrim(v_key) <> '' and jsonb_typeof(v_val) = 'number' then
              perform public.game_set_resource(p_character_id, v_key, public.game_num(v_val));
            end if;
          end loop;
          delete from public.character_resources r
           where r.character_id = p_character_id
             and not exists (
               select 1
               from jsonb_each(v_snapshot -> 'resources') e
               where e.key = r.resource_ref and jsonb_typeof(e.value) = 'number'
             );
        end if;

      when 'CHARACTER_DELETED' then
        update public.characters
           set deleted_at = now(),
               version = version + 1
         where id = p_character_id;

      when 'UNDO_APPLIED' then
        v_note_vis := public.game_apply_inverse_patch(
          p_character_id, p_payload -> 'inversePatch', v_actor_id);

      else
        raise exception 'invalid input: unhandled event type %', p_event_type
          using errcode = '22023';
    end case;
  end if;

  -- 6) Persist the event ----------------------------------------------------
  -- Server-trusted note visibility stamp (see the game_events SELECT policy).
  if p_event_type in ('NOTE_UPSERTED', 'NOTE_DELETED')
     or (p_event_type = 'UNDO_APPLIED' and p_payload #>> '{inversePatch,kind}' = 'note') then
    v_stored_payload := jsonb_set(
      v_stored_payload, '{serverNoteVisibility}',
      to_jsonb(coalesce(v_note_vis, 'private')), true);
  else
    v_stored_payload := v_stored_payload - 'serverNoteVisibility';
  end if;

  -- Snapshots keep only their `party` notes in the log.
  if p_event_type in ('CHARACTER_CREATED', 'CHARACTER_BUILD_UPDATED')
     and jsonb_typeof(v_stored_payload #> '{snapshot,notes}') = 'array' then
    v_stored_payload := jsonb_set(
      v_stored_payload, '{snapshot,notes}',
      coalesce(
        (
          select jsonb_agg(n)
          from jsonb_array_elements(v_stored_payload #> '{snapshot,notes}') n
          where n ->> 'visibility' = 'party'
        ),
        '[]'::jsonb
      )
    );
  end if;

  insert into public.game_events (
    id, campaign_id, session_id, character_id, actor_id, device_id,
    event_type, payload, inverse_patch, base_version, client_created_at
  ) values (
    p_id, p_campaign_id, p_session_id, p_character_id, v_actor_id, btrim(p_device_id),
    p_event_type, v_stored_payload, v_stored_inverse, p_base_version, p_client_created_at
  )
  returning seq into v_seq;

  update public.character_session_state
     set last_seq = v_seq,
         version = version + case
           when p_event_type in ('CHARACTER_CREATED', 'CHARACTER_BUILD_UPDATED', 'CHARACTER_DELETED')
             then 0 else 1 end
   where character_id = p_character_id;

  v_version := public.game_result_version(p_character_id, p_event_type, p_payload);

  return jsonb_build_object(
    'status', 'applied',
    'seq', v_seq,
    'version', v_version,
    'conflict_row', null
  );
end;
$$;

revoke all on function public.apply_game_event(
  uuid, text, text, jsonb, uuid, uuid, text, integer, timestamptz, jsonb
) from public, anon;
grant execute on function public.apply_game_event(
  uuid, text, text, jsonb, uuid, uuid, text, integer, timestamptz, jsonb
) to authenticated;
