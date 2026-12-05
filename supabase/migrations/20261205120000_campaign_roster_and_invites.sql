-- ============================================================================
-- Playable campaign roster: invites, membership RPCs, and the GM write limit.
--
-- Design notes (system-agnostic, per AGENTS.md):
--   * A campaign is a stable roster. `characters.campaign_id` and
--     `character_session_state.session_id` are not rewritten when someone
--     links a character. Authorization already flows through
--     `session_members.character_id`.
--   * The invite secret is returned once by the RPC and stored only as a
--     SHA-256 hash. Regenerating revokes the previous code.
--   * `create_campaign` / `regenerate_campaign_invite` are SECURITY INVOKER
--     (RLS applies). Join, swap, leave and remove are SECURITY DEFINER
--     because a player cannot INSERT or DELETE `session_members`.
--   * A non-owner may only append vitality and condition events. The trigger
--     runs inside `apply_game_event`'s transaction, so a rejected insert
--     rolls the state change back with it.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- campaign_invites
-- ---------------------------------------------------------------------------
create table public.campaign_invites (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  session_id  uuid not null references public.sessions (id) on delete cascade,
  code_hash   text not null,
  created_by  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  constraint campaign_invites_code_hash_not_blank
    check (char_length(btrim(code_hash)) > 0)
);

comment on table public.campaign_invites is
  'Bearer invite for one active session. The plaintext code is never stored; code_hash is SHA-256 hex.';

create unique index campaign_invites_one_active_per_campaign_idx
  on public.campaign_invites (campaign_id)
  where revoked_at is null;

create unique index campaign_invites_active_code_hash_idx
  on public.campaign_invites (code_hash)
  where revoked_at is null;

create index campaign_invites_session_idx
  on public.campaign_invites (session_id);

alter table public.campaign_invites enable row level security;

revoke all on table public.campaign_invites from anon, authenticated;
grant select, insert, update on table public.campaign_invites to authenticated;

create policy "campaign_invites_select_owner"
  on public.campaign_invites for select
  to authenticated
  using (public.is_campaign_owner(campaign_id));

create policy "campaign_invites_insert_owner"
  on public.campaign_invites for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.is_campaign_owner(campaign_id)
    and exists (
      select 1
      from public.sessions s
      where s.id = session_id
        and s.campaign_id = campaign_invites.campaign_id
        and s.deleted_at is null
    )
  );

create policy "campaign_invites_update_owner"
  on public.campaign_invites for update
  to authenticated
  using (public.is_campaign_owner(campaign_id))
  with check (public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- Invite code helpers (not callable by API roles)
-- ---------------------------------------------------------------------------
create or replace function public.campaign_invite_code_hash(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(
    extensions.digest(convert_to(btrim(p_code), 'UTF8'), 'sha256'),
    'hex'
  );
$$;

create or replace function public.campaign_invite_generate_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  raw bytea := extensions.gen_random_bytes(10);
  out text := '';
  i integer;
begin
  for i in 0..9 loop
    out := out || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1);
  end loop;
  return out;
end;
$$;

revoke all on function public.campaign_invite_code_hash(text) from public, anon;
revoke all on function public.campaign_invite_generate_code() from public, anon;
grant execute on function public.campaign_invite_code_hash(text) to authenticated;
grant execute on function public.campaign_invite_generate_code() to authenticated;

-- The single non-deleted active session of a campaign (oldest wins).
create or replace function public.campaign_active_session(p_campaign_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id
    from public.sessions s
   where s.campaign_id = p_campaign_id
     and s.status = 'active'
     and s.deleted_at is null
   order by s.created_at, s.id
   limit 1;
$$;

revoke all on function public.campaign_active_session(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Shared character check for join / swap. Raises; returns nothing.
-- ---------------------------------------------------------------------------
create or replace function public.campaign_assert_player_character(
  p_character_id text,
  p_user_id uuid,
  p_system_key text
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_char public.characters%rowtype;
begin
  if p_character_id is null or btrim(p_character_id) = '' then
    raise exception 'invalid input: character id is required' using errcode = '22023';
  end if;

  select * into v_char
    from public.characters c
   where c.id = btrim(p_character_id);

  if not found or v_char.deleted_at is not null then
    raise exception 'character not found' using errcode = 'P0002';
  end if;
  if v_char.owner_id <> p_user_id then
    raise exception 'character is not yours' using errcode = '42501';
  end if;
  if v_char.character_type <> 'player' then
    raise exception 'character must be a player' using errcode = '42501';
  end if;
  if v_char.system_key <> p_system_key then
    raise exception 'character system does not match the campaign' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.campaign_assert_player_character(text, uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- create_campaign: non-solo campaign + active session + gm seat + invite.
-- SECURITY INVOKER. Does not touch the caller's solo workspace.
-- ---------------------------------------------------------------------------
create or replace function public.create_campaign(
  p_name text,
  p_system_key text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_system_key text := btrim(coalesce(p_system_key, ''));
  v_campaign_id uuid;
  v_session_id uuid;
  v_code text;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if v_system_key = '' then
    raise exception 'invalid input: system key is required' using errcode = '22023';
  end if;

  insert into public.profiles (id, display_name)
  values (v_user_id, '')
  on conflict (id) do nothing;

  insert into public.campaigns (name, owner_id, system_key, is_solo)
  values (v_name, v_user_id, v_system_key, false)
  returning id into v_campaign_id;

  insert into public.sessions (campaign_id, name, status)
  values (v_campaign_id, v_name, 'active')
  returning id into v_session_id;

  insert into public.session_members (session_id, user_id, role)
  values (v_session_id, v_user_id, 'gm');

  v_code := public.campaign_invite_generate_code();
  insert into public.campaign_invites (campaign_id, session_id, code_hash, created_by)
  values (
    v_campaign_id,
    v_session_id,
    public.campaign_invite_code_hash(v_code),
    v_user_id
  );

  return jsonb_build_object(
    'campaign_id', v_campaign_id,
    'session_id', v_session_id,
    'name', v_name,
    'system_key', v_system_key,
    'invite_code', v_code
  );
end;
$$;

comment on function public.create_campaign(text, text) is
  'Creates a non-solo campaign, its active session, the owner gm seat, and the first invite. Returns the plaintext invite code once.';

revoke all on function public.create_campaign(text, text) from public, anon;
grant execute on function public.create_campaign(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- regenerate_campaign_invite: revoke the active code and issue another.
-- ---------------------------------------------------------------------------
create or replace function public.regenerate_campaign_invite(p_campaign_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_session_id uuid;
  v_code text;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_campaign_id is null then
    raise exception 'invalid input: campaign id is required' using errcode = '22023';
  end if;
  if not public.is_campaign_owner(p_campaign_id) then
    raise exception 'only the campaign owner may do this' using errcode = '42501';
  end if;

  select s.id into v_session_id
    from public.sessions s
   where s.campaign_id = p_campaign_id
     and s.status = 'active'
     and s.deleted_at is null
   order by s.created_at, s.id
   limit 1;
  if v_session_id is null then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;

  update public.campaign_invites
     set revoked_at = now()
   where campaign_id = p_campaign_id
     and revoked_at is null;

  v_code := public.campaign_invite_generate_code();
  insert into public.campaign_invites (campaign_id, session_id, code_hash, created_by)
  values (
    p_campaign_id,
    v_session_id,
    public.campaign_invite_code_hash(v_code),
    v_user_id
  );

  return jsonb_build_object(
    'campaign_id', p_campaign_id,
    'session_id', v_session_id,
    'invite_code', v_code
  );
end;
$$;

comment on function public.regenerate_campaign_invite(uuid) is
  'Revokes the active invite and returns a new plaintext code. Owner only.';

revoke all on function public.regenerate_campaign_invite(uuid) from public, anon;
grant execute on function public.regenerate_campaign_invite(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- join_campaign: player seat + character link. Owner cannot join as a player.
-- Already-seated callers swap their character instead of gaining a second row.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- lookup_campaign_invite: name and system only. The code is hashed, never stored.
-- ---------------------------------------------------------------------------
create or replace function public.lookup_campaign_invite(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_hash text;
  v_campaign public.campaigns;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if nullif(pg_catalog.btrim(p_code), '') is null then
    raise exception 'invalid input: invite code is required' using errcode = '22023';
  end if;

  v_hash := public.campaign_invite_code_hash(pg_catalog.btrim(p_code));

  select c.*
    into v_campaign
    from public.campaign_invites i
    join public.campaigns c on c.id = i.campaign_id
    join public.sessions s on s.id = i.session_id
   where i.code_hash = v_hash
     and i.revoked_at is null
     and c.deleted_at is null
     and c.is_solo = false
     and s.deleted_at is null
     and s.status = 'active'
   limit 1;

  if not found then
    raise exception 'invite not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'campaign_id', v_campaign.id,
    'name', v_campaign.name,
    'system_key', v_campaign.system_key
  );
end;
$$;

comment on function public.lookup_campaign_invite(text) is
  'Resolves an invite code to the campaign name and system. Does not reveal the roster.';

revoke all on function public.lookup_campaign_invite(text) from public, anon;
grant execute on function public.lookup_campaign_invite(text) to authenticated;

create or replace function public.join_campaign(
  p_code text,
  p_character_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_code text := btrim(coalesce(p_code, ''));
  v_invite public.campaign_invites%rowtype;
  v_campaign public.campaigns%rowtype;
  v_session public.sessions%rowtype;
  v_member public.session_members%rowtype;
  v_swapped boolean := false;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_code = '' then
    raise exception 'invalid input: invite code is required' using errcode = '22023';
  end if;

  select * into v_invite
    from public.campaign_invites i
   where i.code_hash = public.campaign_invite_code_hash(v_code)
     and i.revoked_at is null;
  if not found then
    raise exception 'invite not found' using errcode = 'P0002';
  end if;

  select * into v_campaign
    from public.campaigns c
   where c.id = v_invite.campaign_id;
  select * into v_session
    from public.sessions s
   where s.id = v_invite.session_id;

  if v_campaign.id is null
     or v_session.id is null
     or v_campaign.deleted_at is not null
     or v_campaign.is_solo
     or v_session.deleted_at is not null
     or v_session.status <> 'active'
     or v_session.campaign_id <> v_campaign.id then
    raise exception 'invite not found' using errcode = 'P0002';
  end if;

  if v_campaign.owner_id = v_user_id then
    raise exception 'campaign owner cannot join as a player' using errcode = '42501';
  end if;

  perform public.campaign_assert_player_character(
    p_character_id, v_user_id, v_campaign.system_key
  );

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('rpv:campaign_join:' || v_session.id::text || ':' || v_user_id::text)
  );

  select * into v_member
    from public.session_members sm
   where sm.session_id = v_session.id
     and sm.user_id = v_user_id;

  if found then
    update public.session_members
       set character_id = btrim(p_character_id)
     where id = v_member.id;
    v_swapped := v_member.character_id is distinct from btrim(p_character_id);
  else
    insert into public.session_members (session_id, user_id, role, character_id)
    values (v_session.id, v_user_id, 'player', btrim(p_character_id));
  end if;

  return jsonb_build_object(
    'campaign_id', v_campaign.id,
    'session_id', v_session.id,
    'name', v_campaign.name,
    'system_key', v_campaign.system_key,
    'role', coalesce(v_member.role, 'player'),
    'character_id', btrim(p_character_id),
    'swapped', v_swapped
  );
end;
$$;

comment on function public.join_campaign(text, text) is
  'Redeems an invite code into a player seat linked to a character the caller owns. Idempotent per user.';

revoke all on function public.join_campaign(text, text) from public, anon;
grant execute on function public.join_campaign(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- set_my_campaign_character: swap the caller's linked character. No invite.
-- ---------------------------------------------------------------------------
create or replace function public.set_my_campaign_character(
  p_campaign_id uuid,
  p_character_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
  v_session_id uuid;
  v_member public.session_members%rowtype;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_campaign_id is null then
    raise exception 'invalid input: campaign id is required' using errcode = '22023';
  end if;

  select * into v_campaign
    from public.campaigns c
   where c.id = p_campaign_id
     and c.deleted_at is null
     and c.is_solo = false;
  if not found then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;

  v_session_id := public.campaign_active_session(p_campaign_id);
  if v_session_id is null then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;

  select * into v_member
    from public.session_members sm
   where sm.session_id = v_session_id
     and sm.user_id = v_user_id;
  if not found then
    raise exception 'not a member of this campaign' using errcode = 'P0002';
  end if;

  perform public.campaign_assert_player_character(
    p_character_id, v_user_id, v_campaign.system_key
  );

  update public.session_members
     set character_id = btrim(p_character_id)
   where id = v_member.id;

  return jsonb_build_object(
    'campaign_id', p_campaign_id,
    'session_id', v_session_id,
    'role', v_member.role,
    'character_id', btrim(p_character_id)
  );
end;
$$;

comment on function public.set_my_campaign_character(uuid, text) is
  'Points the caller''s existing seat at another character they own. Does not change role.';

revoke all on function public.set_my_campaign_character(uuid, text) from public, anon;
grant execute on function public.set_my_campaign_character(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- leave_campaign: a player drops their own seat. The owner cannot.
-- ---------------------------------------------------------------------------
create or replace function public.leave_campaign(p_campaign_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
  v_session_id uuid;
  v_deleted integer;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_campaign_id is null then
    raise exception 'invalid input: campaign id is required' using errcode = '22023';
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found or v_campaign.deleted_at is not null or v_campaign.is_solo then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;
  if v_campaign.owner_id = v_user_id then
    raise exception 'campaign owner cannot leave' using errcode = '42501';
  end if;

  v_session_id := public.campaign_active_session(p_campaign_id);
  if v_session_id is null then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;

  delete from public.session_members sm
   where sm.session_id = v_session_id
     and sm.user_id = v_user_id;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    raise exception 'not a member of this campaign' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'campaign_id', p_campaign_id,
    'session_id', v_session_id,
    'left', true
  );
end;
$$;

comment on function public.leave_campaign(uuid) is
  'Removes the caller''s seat. The character row is kept. The campaign owner cannot leave.';

revoke all on function public.leave_campaign(uuid) from public, anon;
grant execute on function public.leave_campaign(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- remove_campaign_member: owner kicks someone else. The character is kept.
-- ---------------------------------------------------------------------------
create or replace function public.remove_campaign_member(
  p_campaign_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
  v_session_id uuid;
  v_deleted integer;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_campaign_id is null or p_user_id is null then
    raise exception 'invalid input: campaign id and user id are required'
      using errcode = '22023';
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found or v_campaign.deleted_at is not null or v_campaign.is_solo then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;
  if v_campaign.owner_id <> v_actor then
    raise exception 'only the campaign owner may do this' using errcode = '42501';
  end if;
  if p_user_id = v_campaign.owner_id then
    raise exception 'cannot remove the campaign owner' using errcode = '42501';
  end if;

  v_session_id := public.campaign_active_session(p_campaign_id);
  if v_session_id is null then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;

  delete from public.session_members sm
   where sm.session_id = v_session_id
     and sm.user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    raise exception 'member not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'campaign_id', p_campaign_id,
    'session_id', v_session_id,
    'user_id', p_user_id,
    'removed', true
  );
end;
$$;

comment on function public.remove_campaign_member(uuid, uuid) is
  'Owner removes another member''s seat. Does not delete that member''s character.';

revoke all on function public.remove_campaign_member(uuid, uuid) from public, anon;
grant execute on function public.remove_campaign_member(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Non-owners may only record vitality and condition events.
-- ---------------------------------------------------------------------------
create or replace function public.game_events_restrict_non_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if new.event_type = any (array[
    'VITALITY_DAMAGE',
    'VITALITY_HEAL',
    'TEMP_HP_SET',
    'CONDITION_ADDED',
    'CONDITION_REMOVED'
  ]) then
    return new;
  end if;

  select c.owner_id into v_owner
    from public.characters c
   where c.id = new.character_id;

  if v_owner is null or v_owner <> new.actor_id then
    raise exception 'only the character owner may do this' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.game_events_restrict_non_owner() from public, anon, authenticated;

create trigger game_events_restrict_non_owner
  before insert on public.game_events
  for each row execute function public.game_events_restrict_non_owner();

-- ---------------------------------------------------------------------------
-- Realtime: roster changes are hints only. RLS still filters each subscriber.
-- FULL identity so a kick (DELETE) still carries session_id for filters.
-- ---------------------------------------------------------------------------
alter table public.session_members replica identity full;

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
      and tablename = 'session_members'
  ) then
    alter publication supabase_realtime add table public.session_members;
  end if;
end;
$$;
