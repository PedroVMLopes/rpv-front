-- ============================================================================
-- Play sessions: one sitting inside a campaign (name, day, open/closed).
--
-- The roster session (`sessions` + `session_members`) stays the stable table.
-- Opening or closing a play session does not copy seats, revoke invites, or
-- change `sessions.status`. Who is "at the table" is the live roster.
-- ============================================================================

create table public.play_sessions (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  name        text not null,
  played_on   date not null,
  status      text not null default 'open',
  opened_at   timestamptz not null default now(),
  closed_at   timestamptz,
  opened_by   uuid not null references public.profiles (id) on delete cascade,
  constraint play_sessions_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint play_sessions_status_valid
    check (status in ('open', 'closed')),
  constraint play_sessions_closed_at_matches_status
    check (
      (status = 'open' and closed_at is null)
      or (status = 'closed' and closed_at is not null)
    )
);

comment on table public.play_sessions is
  'One sitting of a campaign. Independent of the stable roster session.';

create index play_sessions_campaign_idx
  on public.play_sessions (campaign_id, opened_at desc);

create unique index play_sessions_one_open_idx
  on public.play_sessions (campaign_id)
  where status = 'open';

alter table public.play_sessions enable row level security;

revoke all on table public.play_sessions from anon, authenticated;
grant select on table public.play_sessions to authenticated;

create policy "play_sessions_select_member"
  on public.play_sessions for select
  to authenticated
  using (
    public.is_campaign_owner(campaign_id)
    or public.is_campaign_member(campaign_id)
  );

-- ---------------------------------------------------------------------------
-- Owner gate shared by every play RPC. Not callable by API roles.
-- ---------------------------------------------------------------------------
create or replace function public.play_require_owner(p_campaign_id uuid)
returns public.campaigns
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_campaign_id is null then
    raise exception 'invalid input: campaign id is required' using errcode = '22023';
  end if;

  select * into v_campaign
    from public.campaigns c
   where c.id = p_campaign_id;

  if not found or v_campaign.deleted_at is not null or v_campaign.is_solo then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;
  if v_campaign.owner_id <> v_user then
    raise exception 'only the campaign owner may do this' using errcode = '42501';
  end if;

  return v_campaign;
end;
$$;

revoke all on function public.play_require_owner(uuid) from public, anon, authenticated;

create or replace function public.open_play_session(
  p_campaign_id uuid,
  p_name text,
  p_played_on date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  v_campaign := public.play_require_owner(p_campaign_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if p_played_on is null then
    raise exception 'invalid input: played_on is required' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.play_sessions s
     where s.campaign_id = v_campaign.id
       and s.status = 'open'
  ) then
    raise exception 'a session is already open' using errcode = '23505';
  end if;

  begin
    insert into public.play_sessions (campaign_id, name, played_on, opened_by)
    values (v_campaign.id, v_name, p_played_on, v_campaign.owner_id)
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'a session is already open' using errcode = '23505';
  end;

  return jsonb_build_object(
    'play_session_id', v_id,
    'campaign_id', v_campaign.id,
    'name', v_name,
    'played_on', p_played_on,
    'status', 'open'
  );
end;
$$;

comment on function public.open_play_session(uuid, text, date) is
  'Owner opens the single sitting of a non-solo campaign. Does not touch the roster session.';

revoke all on function public.open_play_session(uuid, text, date) from public, anon;
grant execute on function public.open_play_session(uuid, text, date) to authenticated;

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

comment on function public.close_play_session(uuid) is
  'Owner records the end of the sitting. The roster session stays active.';

revoke all on function public.close_play_session(uuid) from public, anon;
grant execute on function public.close_play_session(uuid) to authenticated;

alter table public.play_sessions replica identity full;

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
      and tablename = 'play_sessions'
  ) then
    alter publication supabase_realtime add table public.play_sessions;
  end if;
end;
$$;
