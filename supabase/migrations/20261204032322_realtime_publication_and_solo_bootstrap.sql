-- ============================================================================
-- P0 Etapa 5 / Migration: Realtime publication + race-free solo workspace
-- bootstrap.
--
-- Design notes (system-agnostic, per AGENTS.md):
--   * `system_key` stays an opaque string; the bootstrap function never
--     inspects it beyond "not blank".
--   * Realtime only broadcasts rows the subscriber may SELECT (RLS applies to
--     `postgres_changes`), so adding tables to the publication does not widen
--     visibility; it only emits change hints that trigger a pull.
--   * The solo workspace is a regular campaign flagged `is_solo = true`: the
--     same RLS / membership model as multiplayer applies (GM role on the
--     owner's own session), no special-case access rules.
--   * `bootstrap_solo_workspace` is SECURITY INVOKER: every statement runs
--     under the caller's RLS. A per-user advisory lock serializes concurrent
--     tabs; the partial unique index is the hard guarantee behind the lock.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Realtime publication (idempotent)
-- ---------------------------------------------------------------------------
do $$
declare
  v_table text;
begin
  if not exists (
    select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  foreach v_table in array array[
    'game_events', 'roll_log', 'characters', 'character_notes'
  ] loop
    if not exists (
      select 1
      from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_table
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I', v_table
      );
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- campaigns.is_solo: at most one active solo campaign per owner.
-- ---------------------------------------------------------------------------
alter table public.campaigns
  add column is_solo boolean not null default false;

comment on column public.campaigns.is_solo is
  'true for the implicit personal workspace created at first sign-in (one active per owner).';

create unique index campaigns_one_active_solo_per_owner_idx
  on public.campaigns (owner_id)
  where is_solo = true and deleted_at is null;

-- ---------------------------------------------------------------------------
-- bootstrap_solo_workspace: idempotent profile + solo campaign + session +
-- GM membership for the calling user.
-- ---------------------------------------------------------------------------
create or replace function public.bootstrap_solo_workspace(
  p_system_key    text,
  p_display_name  text default '',
  p_campaign_name text default 'Solo Campaign',
  p_session_name  text default 'Solo Session'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id          uuid := (select auth.uid());
  v_system_key       text := btrim(coalesce(p_system_key, ''));
  v_display_name     text := btrim(coalesce(p_display_name, ''));
  v_campaign_name    text := coalesce(nullif(btrim(coalesce(p_campaign_name, '')), ''), 'Solo Campaign');
  v_session_name     text := coalesce(nullif(btrim(coalesce(p_session_name, '')), ''), 'Solo Session');
  v_final_name       text;
  v_campaign_id      uuid;
  v_session_id       uuid;
  v_created          boolean := false;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_system_key = '' then
    raise exception 'invalid input: system key is required' using errcode = '22023';
  end if;

  -- Serialize concurrent bootstraps of the same user (multiple login tabs).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('rpv:solo_workspace:' || v_user_id::text)
  );

  -- Profile: create when missing; fill a blank name; never replace a
  -- non-blank name (blank input never clears it either).
  insert into public.profiles (id, display_name)
  values (v_user_id, v_display_name)
  on conflict (id) do update
    set display_name = case
      when btrim(public.profiles.display_name) = '' and excluded.display_name <> ''
        then excluded.display_name
      else public.profiles.display_name
    end;

  select p.display_name into v_final_name
    from public.profiles p
   where p.id = v_user_id;

  -- Solo campaign: find or create.
  select c.id into v_campaign_id
    from public.campaigns c
   where c.owner_id = v_user_id
     and c.is_solo = true
     and c.deleted_at is null
   order by c.created_at, c.id
   limit 1;

  if v_campaign_id is null then
    insert into public.campaigns (name, owner_id, system_key, is_solo)
    values (v_campaign_name, v_user_id, v_system_key, true)
    returning id into v_campaign_id;
    v_created := true;
  end if;

  -- Active session: find or create.
  select s.id into v_session_id
    from public.sessions s
   where s.campaign_id = v_campaign_id
     and s.status = 'active'
     and s.deleted_at is null
   order by s.created_at, s.id
   limit 1;

  if v_session_id is null then
    insert into public.sessions (campaign_id, name, status)
    values (v_campaign_id, v_session_name, 'active')
    returning id into v_session_id;
    v_created := true;
  end if;

  -- GM membership (idempotent).
  insert into public.session_members (session_id, user_id, role)
  values (v_session_id, v_user_id, 'gm')
  on conflict (session_id, user_id) do nothing;

  return jsonb_build_object(
    'profile_id', v_user_id,
    'display_name', coalesce(v_final_name, ''),
    'campaign_id', v_campaign_id,
    'session_id', v_session_id,
    'created', v_created
  );
end;
$$;

comment on function public.bootstrap_solo_workspace(text, text, text, text) is
  'Idempotent per-user bootstrap: profile + personal solo campaign + active session + gm membership. SECURITY INVOKER (RLS applies); serialized per user by an advisory lock.';

revoke all on function public.bootstrap_solo_workspace(text, text, text, text)
  from public, anon;
grant execute on function public.bootstrap_solo_workspace(text, text, text, text)
  to authenticated;
